require('dotenv').config();
const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');
const path = require('node:path');
const { statements } = require('./database');
const { client, publishTicketPanel } = require('./bot');

for (const key of ['DISCORD_TOKEN','DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','DISCORD_REDIRECT_URI','SESSION_SECRET']) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}

const app = express();
app.set('trust proxy', process.env.NODE_ENV==='production' ? 1 : false);
app.use(express.json({limit:'32kb'}));
app.use(session({
  name:'tadqiqat.sid', secret:process.env.SESSION_SECRET, resave:false, saveUninitialized:false,
  cookie:{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:7*24*60*60*1000}
}));
app.use(express.static(path.join(__dirname,'..','public')));

const redirectUri = process.env.DISCORD_REDIRECT_URI;
const oauthUrl = new URL('https://discord.com/oauth2/authorize');
oauthUrl.searchParams.set('client_id',process.env.DISCORD_CLIENT_ID);
oauthUrl.searchParams.set('redirect_uri',redirectUri);
oauthUrl.searchParams.set('response_type','code');
oauthUrl.searchParams.set('scope','identify guilds');

async function discordFetch(url, options={}) {
  const response = await fetch(url,options);
  if (!response.ok) throw new Error(`Discord API returned ${response.status}`);
  return response.json();
}
function requireAuth(req,res,next) { if (!req.session.user) return res.status(401).json({error:'تحتاج إلى تسجيل الدخول.'}); next(); }
function canManage(guild) { return Boolean((BigInt(guild.permissions || '0') & 0x20n) === 0x20n || guild.owner); }
function validId(value) { return value==='' || (typeof value==='string' && /^\d{17,20}$/.test(value)); }
function cleanText(value, fallback, max) { return typeof value==='string' ? value.trim().slice(0,max) : fallback; }

app.get('/auth/login',(req,res)=>{
  const state=crypto.randomBytes(24).toString('hex'); req.session.oauthState=state;
  const url=new URL(oauthUrl); url.searchParams.set('state',state); res.redirect(url.toString());
});
app.get('/auth/callback',async(req,res)=>{
  if (!req.query.code || !req.query.state || req.query.state!==req.session.oauthState) return res.status(400).send('OAuth state check failed. Return to the dashboard and try again.');
  delete req.session.oauthState;
  try {
    const form=new URLSearchParams({client_id:process.env.DISCORD_CLIENT_ID,client_secret:process.env.DISCORD_CLIENT_SECRET,grant_type:'authorization_code',code:req.query.code,redirect_uri:redirectUri});
    const token=await discordFetch('https://discord.com/api/v10/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:form});
    const headers={Authorization:`Bearer ${token.access_token}`};
    const [user,guilds]=await Promise.all([discordFetch('https://discord.com/api/v10/users/@me',{headers}),discordFetch('https://discord.com/api/v10/users/@me/guilds',{headers})]);
    req.session.user={id:user.id,username:user.global_name||user.username,avatar:user.avatar};
    req.session.guilds=guilds.filter(canManage).map(g=>({id:g.id,name:g.name,icon:g.icon,owner:g.owner}));
    res.redirect('/');
  } catch(error) { console.error('OAuth callback failed:',error); res.status(502).send('Discord sign-in failed. Please try again.'); }
});
app.post('/auth/logout',(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get('/api/me',(req,res)=>res.json({user:req.session.user||null,guilds:req.session.guilds||[],inviteUrl:process.env.BOT_INVITE_URL||null}));
app.get('/api/guilds/:id/settings',requireAuth,(req,res)=>{
  if (!(req.session.guilds||[]).some(g=>g.id===req.params.id)) return res.status(403).json({error:'لا تملك صلاحية إدارة هذا السيرفر.'});
  res.json(statements.getSettings.get(req.params.id)||{guild_id:req.params.id});
});
app.put('/api/guilds/:id/settings',requireAuth,(req,res)=>{
  const guildId=req.params.id;
  if (!(req.session.guilds||[]).some(g=>g.id===guildId)) return res.status(403).json({error:'لا تملك صلاحية إدارة هذا السيرفر.'});
  const body=req.body||{};
  const ids=['ticket_channel_id','ticket_category_id','logs_channel_id','welcome_channel_id'];
  if (ids.some(key=>body[key]!==undefined && !validId(body[key]))) return res.status(400).json({error:'معرّف قناة غير صالح.'});
  statements.saveSettings.run({guild_id:guildId,...Object.fromEntries(ids.map(k=>[k,body[k]||null])),
    welcome_title:cleanText(body.welcome_title,'مرحبًا بك في السيرفر!',256),
    welcome_text:cleanText(body.welcome_text,'أهلًا {user}، نورت السيرفر. أصبح عددنا {count} عضوًا.',1000),
    ticket_title:cleanText(body.ticket_title,'تحتاج إلى مساعدة؟',256),
    ticket_text:cleanText(body.ticket_text,'اضغط الزر أدناه لفتح تذكرة خاصة مع فريق الإدارة.',1000)});
  res.json({ok:true,settings:statements.getSettings.get(guildId)});
});
app.post('/api/guilds/:id/publish-ticket',requireAuth,async(req,res)=>{
  const guildId=req.params.id;
  if (!(req.session.guilds||[]).some(g=>g.id===guildId)) return res.status(403).json({error:'لا تملك صلاحية إدارة هذا السيرفر.'});
  const settings=statements.getSettings.get(guildId);
  if (!settings?.ticket_channel_id) return res.status(400).json({error:'احفظ قناة التذاكر أولًا.'});
  const channel=await client.channels.fetch(settings.ticket_channel_id).catch(()=>null);
  if (!channel?.isTextBased() || channel.guildId!==guildId) return res.status(400).json({error:'قناة التذاكر غير موجودة في هذا السيرفر أو ليست نصية.'});
  try { const message=await publishTicketPanel(channel,settings); res.json({ok:true,messageUrl:message.url}); }
  catch(error) { console.error('Ticket panel publish failed:',error); res.status(500).json({error:'تعذر النشر. تحقق من صلاحيات البوت في القناة.'}); }
});
app.get('/api/guilds/:id/logs',requireAuth,(req,res)=>{
  if (!(req.session.guilds||[]).some(g=>g.id===req.params.id)) return res.status(403).json({error:'لا تملك صلاحية إدارة هذا السيرفر.'});
  const rows=require('./database').db.prepare('SELECT actor_id,target_id,action,reason,created_at FROM audit_log WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(req.params.id);
  res.json(rows);
});

app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'..','public','index.html')));
app.use((err,req,res,next)=>{console.error(err); if(!res.headersSent)res.status(500).json({error:'حدث خطأ داخلي.'});});
const port=Number(process.env.PORT)||3000;
const server=app.listen(port,()=>console.log(`Tadqiqat dashboard listening on :${port}`));
client.login(process.env.DISCORD_TOKEN).catch(error=>{console.error('Discord login failed:',error);process.exitCode=1;});
process.on('SIGINT',()=>{server.close();client.destroy();process.exit(0);});

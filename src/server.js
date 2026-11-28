require('dotenv').config();
const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');
const SQLiteStoreFactory = require('connect-sqlite3');
const { rateLimit } = require('express-rate-limit');
const path = require('node:path');
const { statements, db } = require('./database');
const advanced = require('./advanced');
const { client, publishTicketPanel } = require('./bot');
require('./support-store').install(client);
const { startMaintenance } = require('./maintenance');

for (const key of ['DISCORD_TOKEN','DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','DISCORD_REDIRECT_URI','SESSION_SECRET']) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}
const app=express();
app.set('trust proxy',process.env.NODE_ENV==='production'?1:false);
app.use(express.json({limit:'32kb'}));
const SQLiteStore=SQLiteStoreFactory(session);
app.use(session({name:'tadqiqat.sid',secret:process.env.SESSION_SECRET,resave:false,saveUninitialized:false,store:new SQLiteStore({db:'sessions.sqlite',dir:path.join(__dirname,'..','data'),table:'sessions'}),cookie:{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:7*86400000}}));
app.use(rateLimit({windowMs:15*60*1000,limit:300,standardHeaders:'draft-7',legacyHeaders:false}));
app.use('/auth',rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:'draft-7',legacyHeaders:false}));
app.use('/api',rateLimit({windowMs:60*1000,limit:90,standardHeaders:'draft-7',legacyHeaders:false}));
// All writes must originate from the exact dashboard origin. This blocks cross-site form/fetch CSRF.
app.use((req,res,next)=>{
  if(!['POST','PUT','PATCH','DELETE'].includes(req.method))return next();
  const origin=req.get('origin');
  const expected=`${req.protocol}://${req.get('host')}`;
  if(!origin||origin!==expected||req.get('sec-fetch-site')==='cross-site')return res.status(403).json({error:'رفض الطلب: فشل التحقق من مصدره.'});
  next();
});
app.use(express.static(path.join(__dirname,'..','public')));
const redirectUri=process.env.DISCORD_REDIRECT_URI;
const oauthUrl=new URL('https://discord.com/oauth2/authorize');
for(const [k,v] of Object.entries({client_id:process.env.DISCORD_CLIENT_ID,redirect_uri:redirectUri,response_type:'code',scope:'identify guilds'}))oauthUrl.searchParams.set(k,v);
async function discordFetch(url,options={}){const r=await fetch(url,options);if(!r.ok)throw Error(`Discord API returned ${r.status}`);return r.json();}
function auth(req,res,next){if(!req.session.user)return res.status(401).json({error:'سجّل الدخول أولًا.'});next();}
function managed(req,id){return(req.session.guilds||[]).some(g=>g.id===id);}
function guard(req,res){if(!managed(req,req.params.id)){res.status(403).json({error:'ليس لديك صلاحية إدارة السيرفر.'});return false;}return true;}
function validId(x){return x===''||(typeof x==='string'&&/^\d{17,20}$/.test(x));}
function cleanText(x,fallback,max){return typeof x==='string'?x.trim().slice(0,max):fallback;}
function recordSettings(guildId,userId,section,after){db.prepare('INSERT INTO settings_audit(guild_id,actor_id,section,snapshot) VALUES(?,?,?,?)').run(guildId,userId,section,JSON.stringify(after));}

app.get('/auth/login',(req,res)=>{const state=crypto.randomBytes(24).toString('hex');req.session.oauthState=state;const u=new URL(oauthUrl);u.searchParams.set('state',state);res.redirect(u.toString());});
app.get('/auth/callback',async(req,res)=>{
 if(!req.query.code||!req.query.state||req.query.state!==req.session.oauthState)return res.status(400).send('OAuth state check failed.');
 delete req.session.oauthState;
 try{const form=new URLSearchParams({client_id:process.env.DISCORD_CLIENT_ID,client_secret:process.env.DISCORD_CLIENT_SECRET,grant_type:'authorization_code',code:req.query.code,redirect_uri:redirectUri});const token=await discordFetch('https://discord.com/api/v10/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:form});const headers={Authorization:`Bearer ${token.access_token}`};const[user,guilds]=await Promise.all([discordFetch('https://discord.com/api/v10/users/@me',{headers}),discordFetch('https://discord.com/api/v10/users/@me/guilds',{headers})]);req.session.user={id:user.id,username:user.global_name||user.username,avatar:user.avatar};req.session.guilds=guilds.filter(g=>g.owner||((BigInt(g.permissions||'0')&0x20n)===0x20n)).map(g=>({id:g.id,name:g.name,icon:g.icon,owner:g.owner}));res.redirect('/');}catch(e){console.error('OAuth callback:',e);res.status(502).send('تعذر تسجيل الدخول إلى Discord.');}
});
app.post('/auth/logout',(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get('/api/me',(req,res)=>res.json({user:req.session.user||null,guilds:req.session.guilds||[],inviteUrl:process.env.BOT_INVITE_URL||null,supportInviteUrl:process.env.SUPPORT_INVITE_URL||null}));
app.get('/api/guilds/:id/resources',auth,(req,res)=>{if(!guard(req,res))return;const guild=client.guilds.cache.get(req.params.id);if(!guild)return res.status(404).json({error:'البوت غير موجود في هذا السيرفر.'});res.json({channels:guild.channels.cache.filter(c=>c.isTextBased()||c.type===4).map(c=>({id:c.id,name:c.name,type:c.type,parentId:c.parentId})),roles:guild.roles.cache.filter(r=>!r.managed).map(r=>({id:r.id,name:r.name,position:r.position}))});});
app.get('/api/guilds/:id/overview',auth,(req,res)=>{if(!guard(req,res))return;const g=req.params.id;const guild=client.guilds.cache.get(g);const appCounts=db.prepare('SELECT status,COUNT(*) AS count FROM applications WHERE guild_id=? GROUP BY status').all(g);res.json({guildName:guild?.name||req.session.guilds.find(x=>x.id===g)?.name||'',memberCount:guild?.memberCount??null,tickets:db.prepare("SELECT COUNT(*) AS count FROM tickets WHERE guild_id=? AND status='open'").get(g).count,applications:appCounts,support:db.prepare("SELECT status,COUNT(*) AS count FROM support_cases WHERE guild_id=? GROUP BY status").all(g)});});
app.get('/api/guilds/:id/settings',auth,(req,res)=>{if(!guard(req,res))return;res.json(statements.getSettings.get(req.params.id)||{guild_id:req.params.id});});
app.put('/api/guilds/:id/settings',auth,(req,res)=>{const g=req.params.id;if(!guard(req,res))return;const b=req.body||{},ids=['ticket_channel_id','ticket_category_id','logs_channel_id','welcome_channel_id'];if(ids.some(k=>b[k]!==undefined&&!validId(b[k])))return res.status(400).json({error:'معرّف قناة غير صالح.'});statements.saveSettings.run({guild_id:g,...Object.fromEntries(ids.map(k=>[k,b[k]||null])),welcome_title:cleanText(b.welcome_title,'مرحبًا بك في السيرفر!',256),welcome_text:cleanText(b.welcome_text,'أهلًا {user}، نورت السيرفر. أصبح عددنا {count} عضوًا.',1000),ticket_title:cleanText(b.ticket_title,'تحتاج إلى مساعدة؟',256),ticket_text:cleanText(b.ticket_text,'اضغط الزر لفتح تذكرة.',1000)});const saved=statements.getSettings.get(g);recordSettings(g,req.session.user.id,'guild_settings',saved);res.json({ok:true,settings:saved});});
app.get('/api/guilds/:id/features',auth,(req,res)=>{if(!guard(req,res))return;res.json(advanced.getConfig(req.params.id));});
app.put('/api/guilds/:id/features',auth,(req,res)=>{const g=req.params.id;if(!guard(req,res))return;const b=req.body||{},ids=['suggestionChannelId','applicationReviewChannelId','supportCategoryId','supportRoleId','jailRoleId','memberRoleId'];if(ids.some(k=>b[k]!==undefined&&!validId(b[k])))return res.status(400).json({error:'معرّف قناة أو رتبة غير صالح.'});const old=advanced.getConfig(g);const cfg={...old,applicationTitle:cleanText(b.applicationTitle,old.applicationTitle||'التقديم الإداري',45),applicationQuestions:Array.isArray(b.applicationQuestions)?b.applicationQuestions.slice(0,5).map(q=>cleanText(q,'',45)).filter(Boolean):old.applicationQuestions||[],applicationReviewChannelId:b.applicationReviewChannelId??old.applicationReviewChannelId??'',suggestionChannelId:b.suggestionChannelId??old.suggestionChannelId??'',supportCategoryId:b.supportCategoryId??old.supportCategoryId??'',supportRoleId:b.supportRoleId??old.supportRoleId??'',jailRoleId:b.jailRoleId??old.jailRoleId??'',memberRoleId:b.memberRoleId??old.memberRoleId??'',rulesTitle:cleanText(b.rulesTitle,old.rulesTitle||'قوانين السيرفر',100),rulesText:cleanText(b.rulesText,old.rulesText||'يرجى قراءة القوانين.',3000),antiNukeEnabled:b.antiNukeEnabled===undefined?Boolean(old.antiNukeEnabled):Boolean(b.antiNukeEnabled),antiNukeThreshold:Math.max(2,Math.min(20,Number(b.antiNukeThreshold??old.antiNukeThreshold)||4)),antiNukeWindowMinutes:Math.max(1,Math.min(60,Number(b.antiNukeWindowMinutes??old.antiNukeWindowMinutes)||5)),antiNukeAction:(b.antiNukeAction??old.antiNukeAction)==='timeout'?'timeout':'log'};advanced.setConfig(g,cfg);recordSettings(g,req.session.user.id,'feature_settings',cfg);res.json({ok:true,features:cfg});});
app.post('/api/guilds/:id/publish-ticket',auth,async(req,res)=>{const g=req.params.id;if(!guard(req,res))return;const s=statements.getSettings.get(g);if(!s?.ticket_channel_id)return res.status(400).json({error:'احفظ قناة التذاكر أولًا.'});const c=await client.channels.fetch(s.ticket_channel_id).catch(()=>null);if(!c?.isTextBased()||c.guildId!==g)return res.status(400).json({error:'قناة التذاكر غير صالحة.'});try{const m=await publishTicketPanel(c,s);res.json({ok:true,messageUrl:m.url});}catch(e){console.error(e);res.status(500).json({error:'تعذر النشر؛ تحقق من صلاحيات البوت.'});}});
app.post('/api/guilds/:id/publish-rules',auth,async(req,res)=>{if(!guard(req,res))return;const c=await client.channels.fetch(req.body?.channelId).catch(()=>null);if(!c?.isTextBased()||c.guildId!==req.params.id)return res.status(400).json({error:'اختر قناة نصية صالحة من السيرفر.'});await advanced.publishRules(c,advanced.getConfig(req.params.id));res.json({ok:true});});
app.post('/api/guilds/:id/publish-support',auth,async(req,res)=>{if(!guard(req,res))return;const c=await client.channels.fetch(req.body?.channelId).catch(()=>null);if(!c?.isTextBased()||c.guildId!==req.params.id)return res.status(400).json({error:'اختر قناة نصية صالحة من السيرفر.'});const {ActionRowBuilder,ButtonBuilder,ButtonStyle,EmbedBuilder}=require('discord.js');await c.send({embeds:[new EmbedBuilder().setColor(0x9b7bff).setTitle('الدعم الفني لتدقيقات').setDescription('افتح طلبًا خاصًا مع فريق الدعم.')],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tdq:support:open').setLabel('فتح تذكرة دعم فني').setStyle(ButtonStyle.Primary))]});res.json({ok:true});});
app.get('/api/guilds/:id/metrics',auth,(req,res)=>{if(!guard(req,res))return;const g=req.params.id;res.json({applications:db.prepare('SELECT status,COUNT(*) count FROM applications WHERE guild_id=? GROUP BY status').all(g),suggestions:db.prepare('SELECT COUNT(*) count FROM suggestions WHERE guild_id=?').get(g).count,activePolls:db.prepare('SELECT COUNT(*) count FROM polls WHERE guild_id=? AND closed=0 AND closes_at>?').get(g,Date.now()).count,topXp:db.prepare('SELECT user_id,points FROM xp WHERE guild_id=? ORDER BY points DESC LIMIT 10').all(g),shifts:db.prepare('SELECT user_id,started_at,ended_at,report FROM shifts WHERE guild_id=? ORDER BY id DESC LIMIT 50').all(g)});});
app.get('/api/guilds/:id/settings-history',auth,(req,res)=>{if(!guard(req,res))return;res.json(db.prepare('SELECT actor_id,section,snapshot,created_at FROM settings_audit WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(req.params.id).map(r=>({...r,snapshot:JSON.parse(r.snapshot)})));});
app.get('/api/guilds/:id/logs',auth,(req,res)=>{if(!guard(req,res))return;res.json(db.prepare('SELECT actor_id,target_id,action,reason,created_at FROM audit_log WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(req.params.id));});
require('./dashboard-routes').mount(app,client);
app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'..','public','index.html')));
app.use((err,req,res,next)=>{console.error(err);if(!res.headersSent)res.status(500).json({error:'حدث خطأ داخلي.'});});
const server=app.listen(Number(process.env.PORT)||3000,()=>console.log(`Dashboard listening on ${server.address().port}`));
client.login(process.env.DISCORD_TOKEN).then(()=>startMaintenance(client)).catch(e=>{console.error('Discord login failed:',e);process.exitCode=1;});
process.on('SIGINT',()=>{server.close();client.destroy();process.exit(0);});

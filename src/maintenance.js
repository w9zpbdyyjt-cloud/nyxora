const { db }=require('./database');
const fs=require('node:fs');
const path=require('node:path');

// Additive migrations preserve existing installations.
const columns=db.prepare('PRAGMA table_info(jailed_members)').all().map(row=>row.name);
if(columns.length&&!columns.includes('expires_at'))db.exec('ALTER TABLE jailed_members ADD COLUMN expires_at INTEGER');
db.exec(`CREATE TABLE IF NOT EXISTS settings_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,actor_id TEXT NOT NULL,section TEXT NOT NULL,snapshot TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`);

async function closeExpiredPolls(client){
 const due=db.prepare('SELECT * FROM polls WHERE closed=0 AND closes_at<=?').all(Date.now());
 for(const poll of due){
  const votes=safeJson(poll.votes,{}),options=safeJson(poll.options,[]),counts=options.map((_,index)=>Object.values(votes).filter(v=>Number(v)===index).length);
  db.prepare('UPDATE polls SET closed=1 WHERE id=? AND closed=0').run(poll.id);
  try{const channel=await client.channels.fetch(poll.channel_id);const message=await channel.messages.fetch(poll.message_id);const rows=message.components.map(row=>({type:1,components:row.components.map(component=>({...component.toJSON(),disabled:true}))}));const summary=options.map((option,i)=>`${option}: **${counts[i]}**`).join('\n')||'No votes';await message.edit({components:rows,embeds:message.embeds.map(embed=>({title:embed.title,description:`${embed.description||''}\n\n**انتهى ال��صويت / Poll closed**\n${summary}`,color:0x777777}))});}catch(error){console.warn(`Could not finalize poll ${poll.id}:`,error.message);}
 }
}
async function releaseExpiredJails(client){
 const rows=db.prepare('SELECT guild_id,user_id,role_id FROM jailed_members WHERE expires_at IS NOT NULL AND expires_at<=?').all(Date.now());
 for(const jail of rows){try{const guild=await client.guilds.fetch(jail.guild_id);const member=await guild.members.fetch(jail.user_id).catch(()=>null);if(member?.roles.cache.has(jail.role_id))await member.roles.remove(jail.role_id,'Tadqiqat timed jail ended');db.prepare('DELETE FROM jailed_members WHERE guild_id=? AND user_id=?').run(jail.guild_id,jail.user_id);db.prepare('INSERT INTO audit_log(guild_id,actor_id,target_id,action,reason) VALUES(?,NULL,?,?,?)').run(jail.guild_id,jail.user_id,'انتهاء مدة السجن','إزالة تلقائية');}catch(error){console.warn(`Could not release jail ${jail.user_id}:`,error.message);}}
}
function safeJson(value,fallback){try{return JSON.parse(value)}catch{return fallback}}
function backup(){const dir=path.join(__dirname,'..','data','backups');fs.mkdirSync(dir,{recursive:true});const stamp=new Date().toISOString().replace(/[:.]/g,'-');return db.backup(path.join(dir,`tadqiqat-${stamp}.sqlite`)).then(()=>{const files=fs.readdirSync(dir).filter(name=>name.endsWith('.sqlite')).sort().reverse();for(const stale of files.slice(7))fs.unlinkSync(path.join(dir,stale));}).catch(error=>console.error('SQLite backup failed:',error));}
function startMaintenance(client){closeExpiredPolls(client).catch(console.error);releaseExpiredJails(client).catch(console.error);const timer=setInterval(()=>{closeExpiredPolls(client).catch(console.error);releaseExpiredJails(client).catch(console.error);},60_000);timer.unref();backup();const backupTimer=setInterval(()=>backup(),24*60*60*1000);backupTimer.unref();}
module.exports={startMaintenance,backup};

const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { db } = require('./database');

db.exec(`
CREATE TABLE IF NOT EXISTS feature_settings (guild_id TEXT PRIMARY KEY, config TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS applications (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, answers TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', reviewer_id TEXT, decision_note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, decided_at TEXT);
CREATE TABLE IF NOT EXISTS suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT, body TEXT NOT NULL, upvotes TEXT NOT NULL DEFAULT '[]', downvotes TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS xp (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, points INTEGER NOT NULL DEFAULT 0, last_message INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(guild_id,user_id));
CREATE TABLE IF NOT EXISTS polls (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT, title TEXT NOT NULL, options TEXT NOT NULL, votes TEXT NOT NULL DEFAULT '{}', closes_at INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS jailed_members (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, role_id TEXT NOT NULL, moderator_id TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(guild_id,user_id));
CREATE TABLE IF NOT EXISTS anti_nuke_events (guild_id TEXT NOT NULL, executor_id TEXT NOT NULL, action TEXT NOT NULL, created_at INTEGER NOT NULL);
`);
const getConfigStmt=db.prepare('SELECT config FROM feature_settings WHERE guild_id=?');
function getConfig(guildId){try{return JSON.parse(getConfigStmt.get(guildId)?.config||'{}')}catch{return {}}}
function setConfig(guildId,config){db.prepare('INSERT INTO feature_settings(guild_id,config) VALUES(?,?) ON CONFLICT(guild_id) DO UPDATE SET config=excluded.config').run(guildId,JSON.stringify(config));}
const commands=[
 new SlashCommandBuilder().setName('apply').setDescription('إرسال تقديم إداري'),
 new SlashCommandBuilder().setName('suggest').setDescription('إرسال اقتراح').addStringOption(o=>o.setName('text').setDescription('اكتب اقتراحك').setRequired(true).setMaxLength(1500)),
 new SlashCommandBuilder().setName('level').setDescription('عرض مستوى عضو').addUserOption(o=>o.setName('member').setDescription('العضو (اختياري)')),
 new SlashCommandBuilder().setName('leaderboard').setDescription('عرض أعلى الأعضاء نشاطًا'),
 new SlashCommandBuilder().setName('poll').setDescription('إنشاء تصويت').setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages).addStringOption(o=>o.setName('title').setDescription('عنوان التصويت').setRequired(true).setMaxLength(180)).addStringOption(o=>o.setName('options').setDescription('خيارات مفصولة بعلامة | (2 إلى 5)').setRequired(true).setMaxLength(500)).addIntegerOption(o=>o.setName('minutes').setDescription('مدة التصويت بالدقائق').setMinValue(1).setMaxValue(10080).setRequired(true)),
 new SlashCommandBuilder().setName('rules-panel').setDescription('نشر زر الموافقة على القوانين').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
 new SlashCommandBuilder().setName('support-panel').setDescription('نشر لوحة الدعم الفني').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
 new SlashCommandBuilder().setName('jail').setDescription('سجن عضو باستخدام رتبة السجن المضبوطة').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(o=>o.setName('member').setDescription('العضو').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('السبب').setMaxLength(500)),
 new SlashCommandBuilder().setName('unjail').setDescription('إخراج عضو من السجن').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(o=>o.setName('member').setDescription('العضو').setRequired(true)),
 new SlashCommandBuilder().setName('protection').setDescription('تفعيل أو تعطيل حماية Anti-Nuke').setDefaultMemberPermissions(PermissionFlagsBits.Administrator).addBooleanOption(o=>o.setName('enabled').setDescription('حالة الحماية').setRequired(true))
].map(c=>c.toJSON());
const getApp=db.prepare("SELECT id FROM applications WHERE guild_id=? AND user_id=? AND status='pending'");
const createApp=db.prepare('INSERT INTO applications(guild_id,user_id,answers) VALUES(?,?,?)');
const xpGet=db.prepare('SELECT points FROM xp WHERE guild_id=? AND user_id=?');
function levelFor(points){return Math.floor(Math.sqrt(points/100))+1;}
function modalInput(id,label,style=TextInputStyle.Paragraph,required=true){return new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label.slice(0,45)).setStyle(style).setRequired(required).setMaxLength(1000));}
async function publishRules(channel,config){const embed=new EmbedBuilder().setColor(0x9b7bff).setTitle(config.rulesTitle||'قوانين السيرفر').setDescription(config.rulesText||'يرجى قراءة القوانين والضغط على الموافقة للمتابعة.');const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tdq:rules:accept').setLabel('قرأت ووافقت على القوانين').setStyle(ButtonStyle.Success));return channel.send({embeds:[embed],components:[row]});}
async function handle(i,logAction){
 if(i.isChatInputCommand()){
  const cmd=i.commandName, cfg=getConfig(i.guildId);
  if(cmd==='apply'){
   const form=Array.isArray(cfg.applicationQuestions)?cfg.applicationQuestions.slice(0,5):[];
   if(!form.length)return i.reply({content:'لم يضبط مالك السيرفر نموذج التقديم بعد من لوحة التحكم.',ephemeral:true});
   if(getApp.get(i.guildId,i.user.id))return i.reply({content:'لديك تقديم قيد المراجعة بالفعل.',ephemeral:true});
   const modal=new ModalBuilder().setCustomId('tdq:application:submit').setTitle((cfg.applicationTitle||'تقديم إداري').slice(0,45));
   modal.addComponents(...form.map((q,n)=>modalInput(`q${n}`,q)));
   return i.showModal(modal);
  }
  if(cmd==='suggest'){
   const channelId=cfg.suggestionChannelId;
   const channel=channelId?await i.guild.channels.fetch(channelId).catch(()=>null):null;
   if(!channel?.isTextBased())return i.reply({content:'قناة الاقتراحات غير مضبوطة في لوحة التحكم.',ephemeral:true});
   const text=i.options.getString('text',true);
   const id=db.prepare('INSERT INTO suggestions(guild_id,user_id,channel_id,body) VALUES(?,?,?,?)').run(i.guildId,i.user.id,channel.id,text).lastInsertRowid;
   const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`tdq:suggest:up:${id}`).setLabel('👍 0').setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId(`tdq:suggest:down:${id}`).setLabel('👎 0').setStyle(ButtonStyle.Secondary));
   const msg=await channel.send({embeds:[new EmbedBuilder().setColor(0x9b7bff).setTitle('اقتراح جديد').setDescription(text).setFooter({text:`من ${i.user.tag}`}).setTimestamp()],components:[row]});
   db.prepare('UPDATE suggestions SET message_id=? WHERE id=?').run(msg.id,id);return i.reply({content:`تم إرسال اقتراحك: ${msg.url}`,ephemeral:true});
  }
  if(cmd==='level'||cmd==='leaderboard'){
   if(cmd==='level'){const user=i.options.getUser('member')||i.user;const points=xpGet.get(i.guildId,user.id)?.points||0;return i.reply({embeds:[new EmbedBuilder().setColor(0x9b7bff).setTitle(`مستوى ${user.username}`).setThumbnail(user.displayAvatarURL()).setDescription(`**المستوى:** ${levelFor(points)}\n**XP:** ${points}\n**التقدم للمستوى التالي:** ${points%100} / 100 XP`)]});}
   const rows=db.prepare('SELECT user_id,points FROM xp WHERE guild_id=? ORDER BY points DESC LIMIT 10').all(i.guildId);return i.reply({embeds:[new EmbedBuilder().setColor(0x9b7bff).setTitle('🏆 ترتيب النشاط').setDescription(rows.length?rows.map((r,n)=>`${n+1}. <@${r.user_id}> — المستوى ${levelFor(r.points)} (${r.points} XP)`).join('\n'):'لا توجد بيانات نشاط بعد.')]});
  }
  if(cmd==='poll'){
   const opts=i.options.getString('options',true).split('|').map(s=>s.trim()).filter(Boolean);
   if(opts.length<2||opts.length>5)return i.reply({content:'أدخل من خيارين إلى خمسة خيارات وافصل بينها بعلامة |.',ephemeral:true});
   const title=i.options.getString('title',true),minutes=i.options.getInteger('minutes',true),end=Date.now()+minutes*60000;
   const id=db.prepare('INSERT INTO polls(guild_id,channel_id,title,options,closes_at) VALUES(?,?,?,?,?)').run(i.guildId,i.channelId,title,JSON.stringify(opts),end).lastInsertRowid;
   const row=new ActionRowBuilder().addComponents(...opts.map((x,n)=>new ButtonBuilder().setCustomId(`tdq:poll:${id}:${n}`).setLabel(`${n+1}. ${x}`.slice(0,80)).setStyle(ButtonStyle.Primary)));
   const msg=await i.channel.send({embeds:[new EmbedBuilder().setColor(0x9b7bff).setTitle(title).setDescription(opts.map((x,n)=>`${n+1}. ${x}`).join('\n')+`\n\nينتهي <t:${Math.floor(end/1000)}:R>`)],components:[row]});db.prepare('UPDATE polls SET message_id=? WHERE id=?').run(msg.id,id);return i.reply({content:`تم نشر التصويت: ${msg.url}`,ephemeral:true});
  }
  if(cmd==='rules-panel')return publishRules(i.channel,cfg).then(()=>i.reply({content:'تم نشر لوحة القوانين في هذه القناة.',ephemeral:true}));
  if(cmd==='support-panel'){
   const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tdq:support:open').setLabel('فتح تذكرة دعم فني').setEmoji('🛟').setStyle(ButtonStyle.Primary));
   await i.channel.send({embeds:[new EmbedBuilder().setColor(0x9b7bff).setTitle('الدعم الفني لتدقيقات').setDescription('اضغط لفتح طلب خاص. سيطّلع عليه صاحبه وفريق الدعم فقط.')],components:[row]});return i.reply({content:'تم نشر لوحة الدعم.',ephemeral:true});
  }
  if(cmd==='jail'||cmd==='unjail'){
   const member=await i.guild.members.fetch(i.options.getUser('member',true).id).catch(()=>null);if(!member)return i.reply({content:'العضو غير موجود.',ephemeral:true});
   const jailRole=cfg.jailRoleId&&await i.guild.roles.fetch(cfg.jailRoleId).catch(()=>null);if(!jailRole)return i.reply({content:'اضبط رتبة السجن في لوحة التحكم أولًا.',ephemeral:true});
   if(cmd==='jail'){if(member.roles.cache.has(jailRole.id))return i.reply({content:'العضو مسجون بالفعل.',ephemeral:true});await member.roles.add(jailRole,`Jailed by ${i.user.tag}`);db.prepare('INSERT OR REPLACE INTO jailed_members(guild_id,user_id,role_id,moderator_id,reason) VALUES(?,?,?,?,?)').run(i.guildId,member.id,jailRole.id,i.user.id,i.options.getString('reason')||'غير محدد');await logAction(i.guild,i.user.id,member.id,'سجن',i.options.getString('reason')||'غير محدد');return i.reply({content:`تم سجن ${member.user.tag}.`,ephemeral:true});}
   if(!member.roles.cache.has(jailRole.id))return i.reply({content:'العضو ليس مسجونًا بهذه الرتبة.',ephemeral:true});await member.roles.remove(jailRole,`Unjailed by ${i.user.tag}`);db.prepare('DELETE FROM jailed_members WHERE guild_id=? AND user_id=?').run(i.guildId,member.id);await logAction(i.guild,i.user.id,member.id,'فك السجن');return i.reply({content:`تم فك سجن ${member.user.tag}.`,ephemeral:true});
  }
  if(cmd==='protection'){cfg.antiNukeEnabled=i.options.getBoolean('enabled',true);setConfig(i.guildId,cfg);return i.reply({content:`تم ${cfg.antiNukeEnabled?'تفعيل':'تعطيل'} الحماية. اضبط الحدود من لوحة التحكم.`,ephemeral:true});}
 }
 if(i.isModalSubmit()&&i.customId==='tdq:application:submit'){
  const cfg=getConfig(i.guildId),qs=(cfg.applicationQuestions||[]).slice(0,5),answers=qs.map((q,n)=>({question:q,answer:i.fields.getTextInputValue(`q${n}`)}));
  const id=createApp.run(i.guildId,i.user.id,JSON.stringify(answers)).lastInsertRowid;
  const review=cfg.applicationReviewChannelId&&await i.guild.channels.fetch(cfg.applicationReviewChannelId).catch(()=>null);
  if(review?.isTextBased()){const embed=new EmbedBuilder().setColor(0xffc857).setTitle(`تقديم #${id}`).setDescription(`المتقدم: <@${i.user.id}>\n`+answers.map(a=>`**${a.question}**\n${a.answer}`).join('\n\n').slice(0,3500));const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`tdq:application:approve:${id}`).setLabel('قبول').setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId(`tdq:application:reject:${id}`).setLabel('رفض').setStyle(ButtonStyle.Danger));await review.send({embeds:[embed],components:[row]});}
  await logAction(i.guild,i.user.id,null,'إرسال تقديم',`#${id}`);return i.reply({content:'تم حفظ تقديمك وإرساله للمراجعة.',ephemeral:true});
 }
 if(i.isModalSubmit()&&i.customId==='tdq:support:form'){
  const cfg=getConfig(i.guildId),category=cfg.supportCategoryId&&await i.guild.channels.fetch(cfg.supportCategoryId).catch(()=>null);
  const staffRole=cfg.supportRoleId&&await i.guild.roles.fetch(cfg.supportRoleId).catch(()=>null);
  const channel=await i.guild.channels.create({name:`support-${i.user.username.toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,18)||'user'}`,type:ChannelType.GuildText,parent:category?.type===ChannelType.GuildCategory?category.id:undefined,permissionOverwrites:[{id:i.guild.roles.everyone.id,deny:['ViewChannel']},{id:i.user.id,allow:['ViewChannel','SendMessages','ReadMessageHistory','AttachFiles']},{id:i.client.user.id,allow:['ViewChannel','SendMessages','ReadMessageHistory','ManageChannels','AttachFiles']},...(staffRole?[{id:staffRole.id,allow:['ViewChannel','SendMessages','ReadMessageHistory']}]:[])]});
  const close=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tdq:support:close').setLabel('إغلاق الطلب').setStyle(ButtonStyle.Danger));await channel.send({content:`${i.user} ${staffRole||'فريق الدعم'}\n**النوع:** ${i.fields.getTextInputValue('kind')}\n**ماذا حدث؟** ${i.fields.getTextInputValue('details')}\n**متى بدأ؟** ${i.fields.getTextInputValue('when')}`,components:[close]});await logAction(i.guild,i.user.id,channel.id,'فتح طلب دعم فني');return i.reply({content:`تم فتح طلب الدعم: ${channel}`,ephemeral:true});
 }
 if(i.isButton()&&i.customId==='tdq:support:open'){const m=new ModalBuilder().setCustomId('tdq:support:form').setTitle('طلب دعم فني');m.addComponents(modalInput('kind','نوع المشكلة',TextInputStyle.Short),modalInput('details','ماذا حدث؟'),modalInput('when','متى بدأت المشكلة؟',TextInputStyle.Short));return i.showModal(m);}
 if(i.isButton()&&i.customId==='tdq:support:close'){if(!i.memberPermissions?.has(PermissionFlagsBits.ManageChannels)&&!i.channel.name.includes(i.user.username.toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,18)))return i.reply({content:'فقط صاحب الطلب أو فريق الدعم يمكنه الإغلاق.',ephemeral:true});await i.reply({content:`أغلق الطلب بواسطة ${i.user.tag}. سيتم حذف القناة بعد 10 ثوانٍ.`});await logAction(i.guild,i.user.id,i.channelId,'إغلاق طلب دعم فني');setTimeout(()=>i.channel.delete('Support ticket closed').catch(()=>{}),10000);return true;}
 if(i.isButton()&&i.customId==='tdq:rules:accept'){const cfg=getConfig(i.guildId),role=cfg.memberRoleId&&await i.guild.roles.fetch(cfg.memberRoleId).catch(()=>null);if(!role)return i.reply({content:'لم تضبط رتبة العضو في إعدادات القوانين.',ephemeral:true});await i.member.roles.add(role,'Accepted server rules');return i.reply({content:'تم تسجيل موافقتك وفتح صلاحيات العضو.',ephemeral:true});}
 if(i.isButton()&&i.customId.startsWith('tdq:suggest:')){const [, , vote,id]=i.customId.split(':');const row=db.prepare('SELECT * FROM suggestions WHERE id=? AND guild_id=?').get(id,i.guildId);if(!row)return i.reply({content:'الاقتراح غير موجود.',ephemeral:true});let up=JSON.parse(row.upvotes),down=JSON.parse(row.downvotes);const own=vote==='up'?up:down,other=vote==='up'?down:up;if(own.includes(i.user.id))own.splice(own.indexOf(i.user.id),1);else{own.push(i.user.id);const at=other.indexOf(i.user.id);if(at>=0)other.splice(at,1);}db.prepare('UPDATE suggestions SET upvotes=?,downvotes=? WHERE id=?').run(JSON.stringify(up),JSON.stringify(down),id);const rowBtns=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`tdq:suggest:up:${id}`).setLabel(`👍 ${up.length}`).setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId(`tdq:suggest:down:${id}`).setLabel(`👎 ${down.length}`).setStyle(ButtonStyle.Secondary));await i.message.edit({components:[rowBtns]});return i.reply({content:'تم تسجيل تصويتك.',ephemeral:true});}
 if(i.isButton()&&i.customId.startsWith('tdq:poll:')){const [, ,id,choice]=i.customId.split(':');const poll=db.prepare('SELECT * FROM polls WHERE id=? AND guild_id=?').get(id,i.guildId);if(!poll||poll.closed||Date.now()>poll.closes_at)return i.reply({content:'انتهى هذا التصويت.',ephemeral:true});const votes=JSON.parse(poll.votes);votes[i.user.id]=Number(choice);db.prepare('UPDATE polls SET votes=? WHERE id=?').run(JSON.stringify(votes),id);return i.reply({content:'تم تسجيل صوتك. يمكنك تغيير اختيارك بالضغط على خيار آخر.',ephemeral:true});}
 if(i.isButton()&&i.customId.startsWith('tdq:application:')){if(!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild))return i.reply({content:'هذا الإجراء لفريق الإدارة فقط.',ephemeral:true});const [, ,decision,id]=i.customId.split(':');const app=db.prepare("SELECT * FROM applications WHERE id=? AND guild_id=? AND status='pending'").get(id,i.guildId);if(!app)return i.reply({content:'تمت معالجة الطلب بالفعل أو لم يعد موجودًا.',ephemeral:true});const modal=new ModalBuilder().setCustomId(`tdq:application:decision:${decision}:${id}`).setTitle(decision==='approve'?'ملاحظات القبول':'سبب الرفض').addComponents(modalInput('note','ملاحظة للمتقدم (اختياري)',TextInputStyle.Paragraph,false));return i.showModal(modal);}
 if(i.isModalSubmit()&&i.customId.startsWith('tdq:application:decision:')){if(!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild))return i.reply({content:'غير مصرح.',ephemeral:true});const [, , ,decision,id]=i.customId.split(':');const app=db.prepare("SELECT * FROM applications WHERE id=? AND guild_id=? AND status='pending'").get(id,i.guildId);if(!app)return i.reply({content:'تمت معالجة الطلب بالفعل.',ephemeral:true});const note=i.fields.getTextInputValue('note')||'لا توجد ملاحظات';db.prepare("UPDATE applications SET status=?,reviewer_id=?,decision_note=?,decided_at=CURRENT_TIMESTAMP WHERE id=?").run(decision,i.user.id,note,id);const user=await i.client.users.fetch(app.user_id).catch(()=>null);if(user)await user.send(`تم ${decision==='approve'?'قبول':'رفض'} تقديمك في **${i.guild.name}** بواسطة ${i.user.tag}.\nالملاحظة: ${note}`).catch(()=>{});await i.message.edit({components:[]});await logAction(i.guild,i.user.id,app.user_id,decision==='approve'?'قبول تقديم':'رفض تقديم',note);return i.reply({content:'تم تسجيل القرار وإشعار المتقدم.',ephemeral:true});}
 return false;
}
function installEvents(client,logAction){
 client.on('messageCreate',message=>{if(!message.guild||message.author.bot)return;const now=Date.now();const old=xpGet.get(message.guild.id,message.author.id);if(old&&now-old.last_message<60000)return;const gain=8+Math.floor(Math.random()*8);db.prepare('INSERT INTO xp(guild_id,user_id,points,last_message) VALUES(?,?,?,?) ON CONFLICT(guild_id,user_id) DO UPDATE SET points=points+excluded.points,last_message=excluded.last_message').run(message.guild.id,message.author.id,gain,now);});
 const destructiveEvents=[['channelDelete','CHANNEL_DELETE'],['roleDelete','ROLE_DELETE'],['guildBanAdd','MEMBER_BAN_ADD']];
 for(const [event,type] of destructiveEvents)client.on(event,async item=>{const guild=item.guild;if(!guild)return;const cfg=getConfig(guild.id);if(!cfg.antiNukeEnabled)return;try{const logs=await guild.fetchAuditLogs({type,limit:1});const entry=logs.entries.first();if(!entry||Date.now()-entry.createdTimestamp>15000||!entry.executor||entry.executor.id===client.user.id||entry.executor.id===guild.ownerId)return;const threshold=Math.max(2,Math.min(20,Number(cfg.antiNukeThreshold)||4));const windowMs=Math.max(10000,Math.min(3600000,Number(cfg.antiNukeWindowMinutes||5)*60000));db.prepare('DELETE FROM anti_nuke_events WHERE guild_id=? AND created_at<?').run(guild.id,Date.now()-windowMs);db.prepare('INSERT INTO anti_nuke_events(guild_id,executor_id,action,created_at) VALUES(?,?,?,?)').run(guild.id,entry.executor.id,type,Date.now());const count=db.prepare('SELECT COUNT(*) n FROM anti_nuke_events WHERE guild_id=? AND executor_id=?').get(guild.id,entry.executor.id).n;await logAction(guild,null,entry.executor.id,'مراقبة Anti-Nuke',`${type}; count=${count}/${threshold}`);if(count>=threshold&&cfg.antiNukeAction==='timeout'){const member=await guild.members.fetch(entry.executor.id).catch(()=>null);if(member?.moderatable)await member.timeout(60*60*1000,'Tadqiqat Anti-Nuke threshold exceeded').catch(()=>{});}}catch(error){console.error('Anti-Nuke audit check failed:',error.message);}});
}
module.exports={commands,handle,installEvents,getConfig,setConfig,publishRules,levelFor};

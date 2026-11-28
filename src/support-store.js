const { db } = require('./database');

db.exec(`CREATE TABLE IF NOT EXISTS support_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','closed')),
  category TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at TEXT
)`);

function install(client) {
  client.on('messageCreate', async message => {
    try {
      if (!message.guild || !message.channel?.name?.startsWith('support-')) return;
      if (message.author.bot) {
        const existing = db.prepare('SELECT id FROM support_cases WHERE channel_id=?').get(message.channelId);
        if (!existing && message.mentions.users.size) {
          const user = message.mentions.users.find(candidate => candidate.id !== client.user.id);
          if (user) {
            const category = message.content.match(/\*\*النوع:\*\*\s*([^\n]+)/)?.[1] || null;
            const details = message.content.match(/\*\*ماذا حدث؟\*\*\s*([^\n]+)/)?.[1] || null;
            db.prepare('INSERT OR IGNORE INTO support_cases(guild_id,channel_id,user_id,category,details) VALUES(?,?,?,?,?)')
              .run(message.guildId, message.channelId, user.id, category, details);
          }
        }
        if (/أغلق الطلب بواسطة/.test(message.content)) {
          db.prepare("UPDATE support_cases SET status='closed',closed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE channel_id=?")
            .run(message.channelId);
        }
        return;
      }
      const supportCase = db.prepare("SELECT * FROM support_cases WHERE channel_id=? AND status!='closed'").get(message.channelId);
      if (!supportCase) return;
      db.prepare("UPDATE support_cases SET status='in_progress',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='open'").run(supportCase.id);
      if (message.author.id !== supportCase.user_id) {
        const owner = await client.users.fetch(supportCase.user_id).catch(() => null);
        if (owner) await owner.send(`وصل رد جديد من فريق الدعم في **${message.guild.name}**. يمكنك متابعة طلبك في قناة الدعم.`).catch(() => {});
      }
    } catch (error) { console.error('Support case persistence failed:', error); }
  });
  client.on('channelDelete', channel => {
    if (!channel.guildId) return;
    db.prepare("UPDATE support_cases SET status='closed',closed_at=COALESCE(closed_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP WHERE channel_id=?")
      .run(channel.id);
  });
}

module.exports = { install };

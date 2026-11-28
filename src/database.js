const path = require('node:path');
const fs = require('node:fs');
const Database = require('better-sqlite3');

const dataDir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, 'tadqiqat.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id TEXT PRIMARY KEY,
    ticket_channel_id TEXT,
    ticket_category_id TEXT,
    logs_channel_id TEXT,
    welcome_channel_id TEXT,
    welcome_title TEXT NOT NULL DEFAULT 'مرحبًا بك في السي��فر!',
    welcome_text TEXT NOT NULL DEFAULT 'أهلًا {user}، نورت السيرفر. أصبح عددنا {count} عضوًا.',
    ticket_title TEXT NOT NULL DEFAULT 'تحتاج إلى مساعدة؟',
    ticket_text TEXT NOT NULL DEFAULT 'اضغط الزر أدناه لفتح تذكرة خاصة مع فريق الإدارة.',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('open','closed')),
    opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    actor_id TEXT,
    target_id TEXT,
    action TEXT NOT NULL,
    reason TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at TEXT,
    report TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_active_shift_per_user
    ON shifts(guild_id, user_id) WHERE ended_at IS NULL;
`);

const statements = {
  getSettings: db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?'),
  saveSettings: db.prepare(`INSERT INTO guild_settings
    (guild_id,ticket_channel_id,ticket_category_id,logs_channel_id,welcome_channel_id,welcome_title,welcome_text,ticket_title,ticket_text,updated_at)
    VALUES (@guild_id,@ticket_channel_id,@ticket_category_id,@logs_channel_id,@welcome_channel_id,@welcome_title,@welcome_text,@ticket_title,@ticket_text,CURRENT_TIMESTAMP)
    ON CONFLICT(guild_id) DO UPDATE SET ticket_channel_id=excluded.ticket_channel_id,ticket_category_id=excluded.ticket_category_id,
    logs_channel_id=excluded.logs_channel_id,welcome_channel_id=excluded.welcome_channel_id,welcome_title=excluded.welcome_title,
    welcome_text=excluded.welcome_text,ticket_title=excluded.ticket_title,ticket_text=excluded.ticket_text,updated_at=CURRENT_TIMESTAMP`),
  createTicket: db.prepare('INSERT INTO tickets (guild_id,channel_id,user_id,status) VALUES (?,?,?,\'open\')'),
  findOpenTicket: db.prepare("SELECT * FROM tickets WHERE guild_id=? AND user_id=? AND status='open'"),
  closeTicket: db.prepare("UPDATE tickets SET status='closed',closed_at=CURRENT_TIMESTAMP WHERE channel_id=? AND status='open'"),
  ticketByChannel: db.prepare('SELECT * FROM tickets WHERE channel_id=?'),
  log: db.prepare('INSERT INTO audit_log (guild_id,actor_id,target_id,action,reason) VALUES (?,?,?,?,?)'),
  startShift: db.prepare('INSERT INTO shifts (guild_id,user_id) VALUES (?,?)'),
  activeShift: db.prepare('SELECT * FROM shifts WHERE guild_id=? AND user_id=? AND ended_at IS NULL'),
  endShift: db.prepare('UPDATE shifts SET ended_at=CURRENT_TIMESTAMP,report=? WHERE id=? AND ended_at IS NULL')
};

module.exports = { db, statements };

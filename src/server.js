require('dotenv').config();
const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');
const path = require('node:path');
const { statements, db } = require('./database');
const advanced = require('./advanced');
const { client, publishTicketPanel } = require('./bot');
require('./support-store').install(client);

for (const key of ['DISCORD_TOKEN', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_REDIRECT_URI', 'SESSION_SECRET']) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}
const app = express();
app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : false);
app.use(express.json({ limit: '32kb' }));
app.use(session({ name: 'tadqiqat.sid', secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 7 * 86400000 } }));
app.use(express.static(path.join(__dirname, '..', 'public')));
const redirectUri = process.env.DISCORD_REDIRECT_URI;
const oauthUrl = new URL('https://discord.com/oauth2/authorize');
for (const [key, value] of Object.entries({ client_id: process.env.DISCORD_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'identify guilds' })) oauthUrl.searchParams.set(key, value);
async function discordFetch(url, options = {}) { const response = await fetch(url, options); if (!response.ok) throw new Error(`Discord API returned ${response.status}`); return response.json(); }
function auth(req, res, next) { if (!req.session.user) return res.status(401).json({ error: 'سجّل الدخول أولًا.' }); next(); }
function managed(req, id) { return (req.session.guilds || []).some(g => g.id === id); }
function idValid(value) { return value === '' || (typeof value === 'string' && /^\d{17,20}$/.test(value)); }
function cleanText(value, fallback, max) { return typeof value === 'string' ? value.trim().slice(0, max) : fallback; }

app.get('/auth/login', (req, res) => { const state = crypto.randomBytes(24).toString('hex'); req.session.oauthState = state; const url = new URL(oauthUrl); url.searchParams.set('state', state); res.redirect(url.toString()); });
app.get('/auth/callback', async (req, res) => {
  if (!req.query.code || !req.query.state || req.query.state !== req.session.oauthState) return res.status(400).send('OAuth state check failed.');
  delete req.session.oauthState;
  try {
    const form = new URLSearchParams({ client_id: process.env.DISCORD_CLIENT_ID, client_secret: process.env.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code: req.query.code, redirect_uri: redirectUri });
    const token = await discordFetch('https://discord.com/api/v10/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
    const headers = { Authorization: `Bearer ${token.access_token}` };
    const [user, guilds] = await Promise.all([discordFetch('https://discord.com/api/v10/users/@me', { headers }), discordFetch('https://discord.com/api/v10/users/@me/guilds', { headers })]);
    req.session.user = { id: user.id, username: user.global_name || user.username, avatar: user.avatar };
    req.session.guilds = guilds.filter(g => g.owner || ((BigInt(g.permissions || '0') & 0x20n) === 0x20n)).map(g => ({ id: g.id, name: g.name, icon: g.icon, owner: g.owner }));
    res.redirect('/');
  } catch (error) { console.error('OAuth callback:', error); res.status(502).send('تعذر تسجيل الدخول إلى Discord.'); }
});
app.post('/auth/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/me', (req, res) => res.json({ user: req.session.user || null, guilds: req.session.guilds || [], inviteUrl: process.env.BOT_INVITE_URL || null, supportInviteUrl: process.env.SUPPORT_INVITE_URL || null }));
app.get('/api/guilds/:id/settings', auth, (req, res) => { if (!managed(req, req.params.id)) return res.status(403).json({ error: 'ليس لديك صلاحية إدارة السيرفر.' }); res.json(statements.getSettings.get(req.params.id) || { guild_id: req.params.id }); });
app.put('/api/guilds/:id/settings', auth, (req, res) => {
  const guildId = req.params.id; if (!managed(req, guildId)) return res.status(403).json({ error: 'ليس لديك صلاحية إدارة السيرفر.' });
  const body = req.body || {}, ids = ['ticket_channel_id', 'ticket_category_id', 'logs_channel_id', 'welcome_channel_id'];
  if (ids.some(key => body[key] !== undefined && !idValid(body[key]))) return res.status(400).json({ error: 'معرّف قناة غير صالح.' });
  statements.saveSettings.run({ guild_id: guildId, ...Object.fromEntries(ids.map(key => [key, body[key] || null])), welcome_title: cleanText(body.welcome_title, 'مرحبًا بك في السيرفر!', 256), welcome_text: cleanText(body.welcome_text, 'أهلًا {user}، نورت السيرفر. أصبح عددنا {count} عضوًا.', 1000), ticket_title: cleanText(body.ticket_title, 'تحتاج إلى مساعدة؟', 256), ticket_text: cleanText(body.ticket_text, 'اضغط الزر لفتح تذكرة.', 1000) });
  res.json({ ok: true, settings: statements.getSettings.get(guildId) });
});
app.get('/api/guilds/:id/features', auth, (req, res) => { if (!managed(req, req.params.id)) return res.status(403).json({ error: 'ليس لديك صلاحية إدارة السيرفر.' }); res.json(advanced.getConfig(req.params.id)); });
app.put('/api/guilds/:id/features', auth, (req, res) => {
  const guildId = req.params.id; if (!managed(req, guildId)) return res.status(403).json({ error: 'ليس لديك صلاحية إدارة السيرفر.' });
  const body = req.body || {}, ids = ['suggestionChannelId', 'applicationReviewChannelId', 'supportCategoryId', 'supportRoleId', 'jailRoleId', 'memberRoleId'];
  if (ids.some(key => body[key] !== undefined && !idValid(body[key]))) return res.status(400).json({ error: 'معرّف قناة أو رتبة غير صالح.' });
  const existing = advanced.getConfig(guildId);
  const config = { ...existing, applicationTitle: cleanText(body.applicationTitle, existing.applicationTitle || 'التقديم الإداري', 45), applicationQuestions: Array.isArray(body.applicationQuestions) ? body.applicationQuestions.slice(0, 5).map(q => cleanText(q, '', 45)).filter(Boolean) : existing.applicationQuestions || [], applicationReviewChannelId: body.applicationReviewChannelId ?? existing.applicationReviewChannelId ?? '', suggestionChannelId: body.suggestionChannelId ?? existing.suggestionChannelId ?? '', supportCategoryId: body.supportCategoryId ?? existing.supportCategoryId ?? '', supportRoleId: body.supportRoleId ?? existing.supportRoleId ?? '', jailRoleId: body.jailRoleId ?? existing.jailRoleId ?? '', memberRoleId: body.memberRoleId ?? existing.memberRoleId ?? '', rulesTitle: cleanText(body.rulesTitle, existing.rulesTitle || 'قوانين السيرفر', 100), rulesText: cleanText(body.rulesText, existing.rulesText || 'يرجى قراءة القوانين.', 3000), antiNukeEnabled: body.antiNukeEnabled === undefined ? Boolean(existing.antiNukeEnabled) : Boolean(body.antiNukeEnabled), antiNukeThreshold: Math.max(2, Math.min(20, Number(body.antiNukeThreshold ?? existing.antiNukeThreshold) || 4)), antiNukeWindowMinutes: Math.max(1, Math.min(60, Number(body.antiNukeWindowMinutes ?? existing.antiNukeWindowMinutes) || 5)), antiNukeAction: (body.antiNukeAction ?? existing.antiNukeAction) === 'timeout' ? 'timeout' : 'log' };
  advanced.setConfig(guildId, config); res.json({ ok: true, features: config });
});
app.post('/api/guilds/:id/publish-ticket', auth, async (req, res) => {
  const guildId = req.params.id; if (!managed(req, guildId)) return res.status(403).json({ error: 'ليس لديك صلاحية إدارة السيرفر.' });
  const settings = statements.getSettings.get(guildId); if (!settings?.ticket_channel_id) return res.status(400).json({ error: 'احفظ قناة التذاكر أولًا.' });
  const channel = await client.channels.fetch(settings.ticket_channel_id).catch(() => null);
  if (!channel?.isTextBased() || channel.guildId !== guildId) return res.status(400).json({ error: 'قناة التذاكر غير صالحة.' });
  try { const message = await publishTicketPanel(channel, settings); res.json({ ok: true, messageUrl: message.url }); } catch (error) { console.error(error); res.status(500).json({ error: 'تعذر نشر اللوحة؛ تحقق من صلاحيات البوت.' }); }
});
app.get('/api/guilds/:id/metrics', auth, (req, res) => {
  if (!managed(req, req.params.id)) return res.status(403).json({ error: 'ليس لديك صلاحية إدارة السيرفر.' }); const g = req.params.id;
  res.json({ applications: db.prepare('SELECT status,COUNT(*) count FROM applications WHERE guild_id=? GROUP BY status').all(g), suggestions: db.prepare('SELECT COUNT(*) count FROM suggestions WHERE guild_id=?').get(g).count, activePolls: db.prepare('SELECT COUNT(*) count FROM polls WHERE guild_id=? AND closed=0 AND closes_at>?').get(g, Date.now()).count, topXp: db.prepare('SELECT user_id,points FROM xp WHERE guild_id=? ORDER BY points DESC LIMIT 10').all(g), shifts: db.prepare('SELECT user_id,started_at,ended_at,report FROM shifts WHERE guild_id=? ORDER BY id DESC LIMIT 50').all(g) });
});
app.get('/api/guilds/:id/logs', auth, (req, res) => { if (!managed(req, req.params.id)) return res.status(403).json({ error: 'ليس لديك صلاحية إدارة السيرفر.' }); res.json(db.prepare('SELECT actor_id,target_id,action,reason,created_at FROM audit_log WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(req.params.id)); });
require('./dashboard-routes').mount(app, client);
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
app.use((error, req, res, next) => { console.error(error); if (!res.headersSent) res.status(500).json({ error: 'حدث خطأ داخلي.' }); });
const server = app.listen(Number(process.env.PORT) || 3000, () => console.log(`Dashboard listening on ${server.address().port}`));
client.login(process.env.DISCORD_TOKEN).catch(error => { console.error('Discord login failed:', error); process.exitCode = 1; });
process.on('SIGINT', () => { server.close(); client.destroy(); process.exit(0); });

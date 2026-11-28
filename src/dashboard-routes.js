const { db } = require('./database');
const { AttachmentBuilder, EmbedBuilder } = require('discord.js');

function mount(app, client) {
  const authorized = (req, res, next) => {
    if (!req.session?.user) return res.status(401).json({ error: 'سجّل الدخول أولًا.' });
    next();
  };
  const canManage = (req, guildId) => (req.session.guilds || []).some(g => g.id === guildId);
  const guard = (req, res) => {
    if (!canManage(req, req.params.id)) { res.status(403).json({ error: 'ليس لديك صلاحية إدارة هذا السيرفر.' }); return false; }
    return true;
  };

  app.get('/api/guilds/:id/applications', authorized, (req, res) => {
    if (!guard(req, res)) return;
    const rows = db.prepare('SELECT id,user_id,answers,status,reviewer_id,decision_note,created_at,decided_at FROM applications WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(req.params.id);
    res.json(rows.map(row => ({ ...row, answers: safeJson(row.answers, []) })));
  });
  app.post('/api/guilds/:id/applications/:applicationId/decision', authorized, async (req, res) => {
    if (!guard(req, res)) return;
    const decision = req.body?.decision;
    if (!['approved', 'rejected'].includes(decision)) return res.status(400).json({ error: 'قرار غير صالح.' });
    const row = db.prepare("SELECT * FROM applications WHERE id=? AND guild_id=? AND status='pending'").get(req.params.applicationId, req.params.id);
    if (!row) return res.status(404).json({ error: 'الطلب غير موجود أو تمت مراجعته.' });
    const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
    db.prepare("UPDATE applications SET status=?,reviewer_id=?,decision_note=?,decided_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'")
      .run(decision, req.session.user.id, note || 'لا توجد ملاحظات', row.id);
    const user = await client.users.fetch(row.user_id).catch(() => null);
    if (user) await user.send(`تم ${decision === 'approved' ? 'قبول' : 'رفض'} تقديمك في **${req.session.guilds.find(g => g.id === req.params.id)?.name || 'السيرفر'}**.\nالمسؤول: ${req.session.user.username}\nالملاحظة: ${note || 'لا توجد ملاحظات'}`).catch(() => {});
    res.json({ ok: true, notified: Boolean(user) });
  });

  app.get('/api/guilds/:id/support-cases', authorized, (req, res) => {
    if (!guard(req, res)) return;
    const rows = db.prepare('SELECT id,channel_id,user_id,status,category,details,created_at,updated_at,closed_at FROM support_cases WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(req.params.id);
    res.json(rows);
  });
  app.post('/api/guilds/:id/support-cases/:caseId/reply', authorized, async (req, res) => {
    if (!guard(req, res)) return;
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 1800) : '';
    if (!text) return res.status(400).json({ error: 'اكتب نص الرد.' });
    const row = db.prepare("SELECT * FROM support_cases WHERE id=? AND guild_id=? AND status!='closed'").get(req.params.caseId, req.params.id);
    if (!row) return res.status(404).json({ error: 'طلب الدعم غير موجود أو مغلق.' });
    const channel = await client.channels.fetch(row.channel_id).catch(() => null);
    if (!channel?.isTextBased() || channel.guildId !== req.params.id) return res.status(404).json({ error: 'قناة الطلب غير متاحة.' });
    await channel.send({ embeds: [new EmbedBuilder().setColor(0x9b7bff).setTitle('رد فريق الدعم').setDescription(text).setFooter({ text: `بواسطة ${req.session.user.username}` }).setTimestamp()] });
    db.prepare("UPDATE support_cases SET status='in_progress',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id);
    const owner = await client.users.fetch(row.user_id).catch(() => null);
    if (owner) await owner.send(`رد فريق الدعم على طلبك في **${req.session.guilds.find(g => g.id === req.params.id)?.name || 'السيرفر'}**: ${text}`).catch(() => {});
    res.json({ ok: true, notified: Boolean(owner) });
  });
  app.post('/api/guilds/:id/support-cases/:caseId/close', authorized, async (req, res) => {
    if (!guard(req, res)) return;
    const row = db.prepare("SELECT * FROM support_cases WHERE id=? AND guild_id=? AND status!='closed'").get(req.params.caseId, req.params.id);
    if (!row) return res.status(404).json({ error: 'طلب الدعم غير موجود أو مغلق.' });
    const channel = await client.channels.fetch(row.channel_id).catch(() => null);
    if (channel?.isTextBased()) {
      const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
      if (messages) {
        const transcript = [...messages.values()].reverse().map(m => `[${m.createdAt.toISOString()}] ${m.author.tag}: ${m.cleanContent}`).join('\n');
        const guild = await client.guilds.fetch(req.params.id).catch(() => null);
        const settings = guild && db.prepare('SELECT logs_channel_id FROM guild_settings WHERE guild_id=?').get(req.params.id);
        const log = settings?.logs_channel_id && guild ? await guild.channels.fetch(settings.logs_channel_id).catch(() => null) : null;
        if (log?.isTextBased()) await log.send({ content: `سجل طلب الدعم #${row.id} — أغلقه ${req.session.user.username}`, files: [new AttachmentBuilder(Buffer.from(transcript || 'لا توجد رسائل', 'utf8'), { name: `support-${row.id}.txt` })] }).catch(() => {});
      }
      await channel.send(`أغلق طلب الدعم من لوحة التحكم بواسطة ${req.session.user.username}.`).catch(() => {});
    }
    db.prepare("UPDATE support_cases SET status='closed',closed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id);
    const owner = await client.users.fetch(row.user_id).catch(() => null);
    if (owner) await owner.send('تم إغلاق طلب الدعم الخاص بك.').catch(() => {});
    if (channel) setTimeout(() => channel.delete('Support case closed from Tadqiqat dashboard').catch(() => {}), 10000);
    res.json({ ok: true });
  });

  app.get('/api/guilds/:id/tickets', authorized, (req, res) => {
    if (!guard(req, res)) return;
    res.json(db.prepare('SELECT id,channel_id,user_id,status,opened_at,closed_at FROM tickets WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(req.params.id));
  });
  app.post('/api/guilds/:id/tickets/:ticketId/close', authorized, async (req, res) => {
    if (!guard(req, res)) return;
    const ticket = db.prepare("SELECT * FROM tickets WHERE id=? AND guild_id=? AND status='open'").get(req.params.ticketId, req.params.id);
    if (!ticket) return res.status(404).json({ error: 'التذكرة غير موجودة أو مغلقة.' });
    const channel = await client.channels.fetch(ticket.channel_id).catch(() => null);
    if (channel?.isTextBased()) {
      const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
      const text = messages ? [...messages.values()].reverse().map(m => `[${m.createdAt.toISOString()}] ${m.author.tag}: ${m.cleanContent}`).join('\n') : 'تعذر تحميل الرسائل';
      const guild = await client.guilds.fetch(req.params.id).catch(() => null);
      const settings = db.prepare('SELECT logs_channel_id FROM guild_settings WHERE guild_id=?').get(req.params.id);
      const log = settings?.logs_channel_id && guild ? await guild.channels.fetch(settings.logs_channel_id).catch(() => null) : null;
      if (log?.isTextBased()) await log.send({ content: `سجل التذكرة #${ticket.id} — أغلقها ${req.session.user.username}`, files: [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: `ticket-${ticket.id}.txt` })] }).catch(() => {});
      await channel.send(`أغلقت التذكرة من لوحة التحكم بواسطة ${req.session.user.username}.`).catch(() => {});
    }
    db.prepare("UPDATE tickets SET status='closed',closed_at=CURRENT_TIMESTAMP WHERE id=?").run(ticket.id);
    if (channel) setTimeout(() => channel.delete('Ticket closed from Tadqiqat dashboard').catch(() => {}), 10000);
    res.json({ ok: true });
  });
}
function safeJson(value, fallback) { try { return JSON.parse(value); } catch { return fallback; } }
module.exports = { mount };

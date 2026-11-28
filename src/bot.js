const { Client, GatewayIntentBits, Partials, REST, Routes, SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder } = require('discord.js');
const { statements, db } = require('./database');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.Channel]
});

const commands = [
  new SlashCommandBuilder().setName('ticket-panel').setDescription('نشر لوحة التذاكر من إعدادات لوحة التحكم').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder().setName('ban').setDescription('حظر عضو').setDefaultMemberPermissions(PermissionFlagsBits.BanMembers).addUserOption(o=>o.setName('member').setDescription('العضو').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('السبب').setMaxLength(400).setRequired(false)),
  new SlashCommandBuilder().setName('kick').setDescription('طرد عضو').setDefaultMemberPermissions(PermissionFlagsBits.KickMembers).addUserOption(o=>o.setName('member').setDescription('العضو').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('السبب').setMaxLength(400).setRequired(false)),
  new SlashCommandBuilder().setName('timeout').setDescription('إسكات عضو مؤقتًا').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(o=>o.setName('member').setDescription('العضو').setRequired(true)).addIntegerOption(o=>o.setName('minutes').setDescription('المدة بالدقائق').setMinValue(1).setMaxValue(40320).setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('السبب').setMaxLength(400).setRequired(false)),
  new SlashCommandBuilder().setName('shift').setDescription('بدء أو إنهاء شفتك الإدارية').addSubcommand(s=>s.setName('start').setDescription('بدء الشفت')).addSubcommand(s=>s.setName('end').setDescription('إنهاء الشفت وإرسال تقرير').addStringOption(o=>o.setName('report').setDescription('ملخص ما أنجزته (اكتب: لم يحدث شيء إن لزم)').setMaxLength(1000).setRequired(true)))
].map(c=>c.toJSON());

async function logAction(guild, actorId, targetId, action, reason='') {
  statements.log.run(guild.id, actorId || null, targetId || null, action, reason || null);
  const settings = statements.getSettings.get(guild.id);
  if (!settings?.logs_channel_id) return;
  const channel = await guild.channels.fetch(settings.logs_channel_id).catch(()=>null);
  if (channel?.isTextBased()) {
    const embed = new EmbedBuilder().setColor(0x9b59b6).setTitle('سجل تدقيقات').addFields(
      {name:'الإجراء',value:String(action).slice(0,200),inline:true},
      {name:'المسؤول',value:actorId ? `<@${actorId}>` : 'النظام',inline:true},
      {name:'الهدف',value:targetId ? `<@${targetId}>` : '—',inline:true},
      {name:'السبب',value:String(reason || 'لم يحدد').slice(0,1000)}
    ).setTimestamp();
    await channel.send({embeds:[embed]}).catch(()=>{});
  }
}

async function publishTicketPanel(channel, settings) {
  const embed = new EmbedBuilder().setColor(0x9b59b6).setTitle(settings.ticket_title).setDescription(settings.ticket_text).setFooter({text:'تدقيقات • نظام التذاكر'});
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tadqiqat:ticket:create').setLabel('فتح تذكرة').setEmoji('🎫').setStyle(ButtonStyle.Primary));
  return channel.send({embeds:[embed],components:[row]});
}

client.once('ready', async () => {
  console.log(`Tadqiqat online as ${client.user.tag}`);
  try { await new REST({version:'10'}).setToken(process.env.DISCORD_TOKEN).put(Routes.applicationCommands(process.env.DISCORD_CLIENT_ID), {body:commands}); }
  catch (error) { console.error('Could not register slash commands:', error.message); }
});

client.on('guildMemberAdd', async member => {
  const settings = statements.getSettings.get(member.guild.id);
  if (!settings?.welcome_channel_id) return;
  const channel = await member.guild.channels.fetch(settings.welcome_channel_id).catch(()=>null);
  if (!channel?.isTextBased()) return;
  const title = settings.welcome_title.replaceAll('{user}', member.user.username).replaceAll('{count}', String(member.guild.memberCount));
  const description = settings.welcome_text.replaceAll('{user}', `<@${member.id}>`).replaceAll('{count}', String(member.guild.memberCount));
  await channel.send({embeds:[new EmbedBuilder().setColor(0x9b59b6).setTitle(title.slice(0,256)).setDescription(description.slice(0,4000)).setThumbnail(member.user.displayAvatarURL()).setTimestamp()]}).catch(()=>{});
  await logAction(member.guild, null, member.id, 'دخول عضو');
});

client.on('guildMemberRemove', member => logAction(member.guild, null, member.id, 'مغادرة عضو').catch(console.error));

client.on('interactionCreate', async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const command = interaction.commandName;
      if (command === 'ticket-panel') {
        const settings = statements.getSettings.get(interaction.guildId);
        if (!settings?.ticket_channel_id) return interaction.reply({content:'حدد قناة التذاكر واحفظ الإعدادات من لوحة التحكم أولًا.',ephemeral:true});
        const channel = await interaction.guild.channels.fetch(settings.ticket_channel_id).catch(()=>null);
        if (!channel?.isTextBased()) return interaction.reply({content:'قناة التذاكر غير متاحة أو ليست قناة نصية.',ephemeral:true});
        await publishTicketPanel(channel, settings);
        await logAction(interaction.guild, interaction.user.id, null, 'نشر لوحة التذاكر');
        return interaction.reply({content:`تم نشر لوحة التذاكر في ${channel}.`,ephemeral:true});
      }
      if (command === 'shift') {
        if (interaction.options.getSubcommand()==='start') {
          if (statements.activeShift.get(interaction.guildId, interaction.user.id)) return interaction.reply({content:'لديك شفت مفتوح بالفعل.',ephemeral:true});
          statements.startShift.run(interaction.guildId, interaction.user.id);
          await logAction(interaction.guild, interaction.user.id, interaction.user.id, 'بدء شفت');
          return interaction.reply({content:'بدأ الشفت وتم تسجيله.',ephemeral:true});
        }
        const active = statements.activeShift.get(interaction.guildId, interaction.user.id);
        if (!active) return interaction.reply({content:'لا يوجد شفت مفتوح لإنهائه.',ephemeral:true});
        const report = interaction.options.getString('report', true);
        statements.endShift.run(report, active.id);
        await logAction(interaction.guild, interaction.user.id, interaction.user.id, 'إنهاء شفت', report);
        return interaction.reply({content:'تم إنهاء الشفت وحفظ التقرير.',ephemeral:true});
      }
      const member = interaction.options.getMember('member');
      if (!member) return interaction.reply({content:'تعذر العثور على العضو في هذا السيرفر.',ephemeral:true});
      const reason = interaction.options.getString('reason') || `بواسطة ${interaction.user.tag}`;
      if (command==='ban') {
        if (!member.bannable) return interaction.reply({content:'لا أستطيع حظر هذا العضو. تحقق من ترتيب الرتب وصلاحيات البوت.',ephemeral:true});
        await member.ban({reason});
      } else if (command==='kick') {
        if (!member.kickable) return interaction.reply({content:'لا أستطيع طرد هذا العضو. تحقق من ترتيب الرتب وصلاحيات البوت.',ephemeral:true});
        await member.kick(reason);
      } else if (command==='timeout') {
        if (!member.moderatable) return interaction.reply({content:'لا أستطيع إسكات هذا العضو. تحقق من ترتيب الرتب وصلاحيات البوت.',ephemeral:true});
        await member.timeout(interaction.options.getInteger('minutes',true)*60000, reason);
      }
      await logAction(interaction.guild, interaction.user.id, member.id, command, reason);
      return interaction.reply({content:`تم تنفيذ ${command} على ${member.user.tag}. السبب: ${reason}`,ephemeral:true});
    }

    if (interaction.isButton() && interaction.customId==='tadqiqat:ticket:create') {
      const existing = statements.findOpenTicket.get(interaction.guildId, interaction.user.id);
      if (existing) return interaction.reply({content:`لديك تذكرة مفتوحة بالفعل: <#${existing.channel_id}>`,ephemeral:true});
      const modal = new ModalBuilder().setCustomId('tadqiqat:ticket:reason').setTitle('فتح تذكرة دعم');
      const input = new TextInputBuilder().setCustomId('reason').setLabel('كيف يمكننا مساعدتك؟').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(800);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && interaction.customId==='tadqiqat:ticket:reason') {
      const settings = statements.getSettings.get(interaction.guildId);
      if (!settings?.ticket_channel_id) return interaction.reply({content:'نظام التذاكر غير مهيأ في هذا السيرفر.',ephemeral:true});
      const parent = settings.ticket_category_id ? await interaction.guild.channels.fetch(settings.ticket_category_id).catch(()=>null) : null;
      if (settings.ticket_category_id && (!parent || parent.type!==ChannelType.GuildCategory)) return interaction.reply({content:'تصنيف التذاكر المحفوظ غير صالح. حدّثه من لوحة التحكم.',ephemeral:true});
      const safeName = interaction.user.username.toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,18) || 'member';
      const channel = await interaction.guild.channels.create({
        name:`ticket-${safeName}`.slice(0,90), type:ChannelType.GuildText, parent:parent?.id,
        topic:`Tadqiqat ticket | owner:${interaction.user.id}`,
        permissionOverwrites:[
          {id:interaction.guild.roles.everyone.id,deny:['ViewChannel']},
          {id:interaction.user.id,allow:['ViewChannel','SendMessages','ReadMessageHistory','AttachFiles']},
          {id:client.user.id,allow:['ViewChannel','SendMessages','ReadMessageHistory','ManageChannels','AttachFiles']}
        ]
      });
      statements.createTicket.run(interaction.guildId, channel.id, interaction.user.id);
      const closeRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tadqiqat:ticket:close').setLabel('إغلاق التذكرة').setEmoji('🔒').setStyle(ButtonStyle.Danger));
      await channel.send({content:`${interaction.user} فريق الدعم سيجيبك هنا.\n**وصف المشكلة:**\n${interaction.fields.getTextInputValue('reason')}`,components:[closeRow]});
      await logAction(interaction.guild, interaction.user.id, channel.id, 'فتح تذكرة');
      return interaction.reply({content:`تم فتح تذكرتك: ${channel}`,ephemeral:true});
    }

    if (interaction.isButton() && interaction.customId==='tadqiqat:ticket:close') {
      const ticket = statements.ticketByChannel.get(interaction.channelId);
      if (!ticket || ticket.status!=='open') return interaction.reply({content:'هذه التذكرة مغلقة بالفعل.',ephemeral:true});
      const isOwner = interaction.user.id===ticket.user_id;
      if (!isOwner && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) return interaction.reply({content:'يمكن لصاحب التذكرة أو فريق الإدارة إغلاقها.',ephemeral:true});
      await interaction.deferReply();
      const messages = await interaction.channel.messages.fetch({limit:100}).catch(()=>null);
      const lines = messages ? [...messages.values()].reverse().map(m=>`[${m.createdAt.toISOString()}] ${m.author.tag}: ${m.cleanContent}${m.attachments.size ? ' | '+[...m.attachments.values()].map(a=>a.url).join(', ') : ''}`) : ['تعذر جلب الرسائل'];
      const transcript = new AttachmentBuilder(Buffer.from(lines.join('\n'), 'utf8'), {name:`transcript-${interaction.channelId}.txt`});
      const settings = statements.getSettings.get(interaction.guildId);
      const logChannel = settings?.logs_channel_id ? await interaction.guild.channels.fetch(settings.logs_channel_id).catch(()=>null) : null;
      if (logChannel?.isTextBased()) await logChannel.send({content:`سجل محادثة التذكرة ${interaction.channel} — أغلقها ${interaction.user}`,files:[transcript]}).catch(()=>{});
      statements.closeTicket.run(interaction.channelId);
      await logAction(interaction.guild, interaction.user.id, ticket.user_id, 'إغلاق تذكرة');
      await interaction.editReply('أُغلقت التذكرة. سيتم حذف القناة بعد خمس ثوانٍ.');
      setTimeout(()=>interaction.channel.delete('Tadqiqat ticket closed').catch(()=>{}),5000);
    }
  } catch (error) {
    console.error('Interaction failed:', error);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) await interaction.reply({content:'حدث خطأ أثناء تنفيذ الطلب. تحقق من صلاحيات البوت ثم راجع سجل الخادم.',ephemeral:true}).catch(()=>{});
  }
});

client.on('error', error => console.error('Discord client error:', error));
module.exports = { client, publishTicketPanel };

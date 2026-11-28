# تدقيقات | Tadqiqat

A Node.js + Discord.js bot with a Discord OAuth2 dashboard and persistent SQLite storage. This first implementation provides real, connected ticket panels/tickets with transcript export, configurable welcome messages, moderation slash commands, shift tracking, and an audit log. It deliberately does not present unfinished modules as working features.

## Requirements
- Node.js 20+
- A Discord application and bot, with the `bot` and `applications.commands` OAuth scopes
- Enable **Server Members Intent** in the Discord Developer Portal for welcome events
- Bot permissions: Manage Channels, View Channels, Send Messages, Read Message History, Attach Files, Ban Members, Kick Members, Moderate Members, and View Audit Log as needed

## Setup
1. Copy `.env.example` to `.env`; set the Discord token, client ID/secret, callback URL, and a strong session secret.
2. In the Discord Developer Portal, add the exact `DISCORD_REDIRECT_URI` to OAuth2 Redirects and enable Server Members Intent.
3. Install and start:
   ```sh
   npm install
   npm start
   ```
4. Open `http://localhost:3000`, sign in with Discord, and select a server where you have Manage Server permission.
5. Set a ticket channel (and optionally a category, logs channel, and welcome channel), save, then publish the ticket panel. Bot slash commands are registered at startup.

The SQLite database is created at `data/tadqiqat.sqlite`. Keep `.env` and `data/` private and back up the database.

## Working functionality
- Discord OAuth2 sign-in; server list is filtered to servers the signed-in user can manage.
- Authenticated dashboard updates per-server ticket and welcome configuration, and publishes a real ticket panel using the bot.
- Ticket button opens a private channel; opening/closing is persisted and logged. Closing uploads a plain-text conversation transcript when possible.
- `/ticket-panel` publishes a panel from saved configuration.
- `/ban`, `/kick`, `/timeout`, and `/shift` enforce Discord permissions and record moderation/shift events. Shift sessions cannot overlap; ending a shift records its report.
- Member joins post the configured welcome message; important bot actions are written to the configured log channel when available and to SQLite.

## Security and deployment notes
- Never commit `.env`, bot tokens, OAuth secrets, or the SQLite database.
- Serve behind HTTPS in production; set `NODE_ENV=production` and use a strong `SESSION_SECRET`.
- The built-in express-session memory store is for a single-process starter deployment only. Use a persistent session store and configure trusted proxy/cookie settings before production scaling.
- SQLite is suitable for a single-instance deployment. Use a managed database and migrations before horizontal scaling.
- Grant the bot only the permissions it needs and keep its role below trusted staff roles.

Applications, anti-nuke, jail, XP, suggestions, polls, rules acceptance, staff ratings/weekly reports, and the website support-ticket integration are not implemented in this initial delivery. They are intentionally not represented as working dashboard controls. The natural-language room creation idea remains optional and is omitted.

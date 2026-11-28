# Tadqiqat | تد��يقات

Node.js 20+ / discord.js 14 bot with Discord OAuth2 dashboard and SQLite persistence.

## Setup
- Copy `.env.example` to `.env`; configure Discord bot credentials, OAuth callback, a long random session secret, and optionally `SUPPORT_INVITE_URL`/`BOT_INVITE_URL`. Never commit `.env` or `data/`.
- Register the callback URL in Discord Developer Portal. Enable Server Members, Message Content, and Server Moderation intents.
- `npm install && npm start`; visit the configured dashboard URL and sign in using a Discord account with Manage Server permission.
- Configure channel/role IDs in the dashboard. The bot needs the relevant channel, thread/message, audit-log and moderation permissions. Configure support staff role, review channel and jail/member roles before using those modules.

## Connected functionality in this branch
- OAuth login, per-guild settings, ticket panel publishing, ticket records and dashboard close/transcript.
- Application settings (up to five questions), persistent review queue, dashboard decisions, reviewer identity, and applicant DM.
- Support-channel case persistence, status changes, staff replies from the dashboard, user DM notices, transcript logging, close action and optional official invite link.
- Welcome/join/leave logging, ban/kick/timeout, shift tracking/reports, suggestion votes, polls, XP, rules acceptance, jail/unjail, and basic configurable Anti-Nuke events.
- Dashboard feature settings, ticket/application/support management, audit-log and metrics views. Arabic/English UI toggle and responsive layout.

## Limitations
This is not a production-ready completion of every original specification. This stage does not add multiple ticket types/images/custom button colors; up to three independent application forms and typed answers; Discord channel/role picker; support screenshot uploads or full website-created case flow; weekly staff summaries/ratings and immutable edit history; timed jail release or jail-room provisioning; complete anti-nuke coverage/rollback; automatically refreshed poll results; graphics-based XP cards; rules channel permission management; or description-to-room generation. Browser/device e2e tests against Discord require valid credentials, a deployed callback, a bot, and a test guild; they have not been run in this environment. Express's default in-memory session store is single-process only; production requires HTTPS, persistent session storage, rate limiting, CSRF defenses, backups, and monitoring.

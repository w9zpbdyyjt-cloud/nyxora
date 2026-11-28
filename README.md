# تدقيقات | Tadqiqat

Node.js 20+ / Discord.js bot with a Discord OAuth2 dashboard and persistent SQLite data.

## Run
1. Copy `.env.example` to `.env`; provide Discord bot token, application ID/secret, callback URL, and a long random session secret. Never commit `.env` or `data/`.
2. Add the exact OAuth redirect URL in Discord Developer Portal. Enable Server Members, Message Content, and Server Moderation intents.
3. Install and start with `npm install && npm start`. The SQLite database is created under `data/`.
4. Log in to the dashboard with a Discord account that has Manage Server permission, then choose the server. Configure ticket/welcome channels and the Features JSON API (or settings stored in `feature_settings`). Invite the bot with `bot` and `applications.commands` scopes and the required channel/moderation permissions.

## Implemented functionality
- Discord OAuth2 login and guild authorization; per-guild SQLite settings and authenticated dashboard APIs.
- Ticket panel, private ticket channels, persisted open/close state and transcript export.
- Welcome/join/leave logging, ban/kick/timeout moderation commands, and auditable shift start/end reports.
- Application forms (up to five questions), review-channel approve/reject buttons, decision notes, and applicant DM.
- Suggestions with persistent up/down votes; multi-option polls with persistent votes and expiry timestamps; XP and leaderboard.
- Rules acceptance role assignment, support private ticket creation and close flow, configurable jail role and jail/unjail commands.
- Optional Anti-Nuke monitoring for channel/role deletion and bans, threshold/window settings, audit logging, and configurable timeout response. It is disabled until enabled and requires View Audit Log and Moderate Members permissions.
- Dashboard APIs expose settings, feature configuration, logs, metrics, and ticket-panel publishing.

## Important limitations / required setup
Discord credentials, configured channel/role IDs, and a live Discord environment are required for end-to-end testing. The support request flow is Discord-based; website-to-support case synchronization, attachment intake, weekly staff reports/ratings, timed jail release, role/channel create/update Anti-Nuke actions, polls' scheduled message refresh/closure, and descriptive room creation are not implemented. Anti-Nuke is a basic configurable detector, not a guarantee against destructive actors; test with safe thresholds and retain a human owner override. Use a persistent session store and HTTPS for production; the default express-session memory store is single-process development configuration.

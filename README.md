# Tadqiqat | تدقيقات

## Run locally
1. Node.js 20+. Copy `.env.example` to `.env`; set the Discord application credentials and a strong random `SESSION_SECRET` locally or in deployment secrets.
2. In Discord Developer Portal, configure the exact `DISCORD_REDIRECT_URI`. Enable the Server Members, Message Content, and Server Moderation intents.
3. Run `npm install && npm start`, then open the configured dashboard URL. The bot and dashboard start together; SQLite data and sessions live under `data/`.
4. The dashboard requires Manage Server permission. The bot requires the least permissions necessary for each configured module.

## Existing functionality retained
Discord OAuth, tickets, applications, Discord support requests, welcome messages, moderation, shift records, suggestions, polls, XP, rules acceptance, jail role, Anti-Nuke base monitoring, and Arabic/English dashboard remain in the current branch.

## Added in this phase
- Persistent SQLite-backed web sessions instead of Express's in-memory store.
- Same-origin checks on all mutating HTTP methods and rate limits for general API, API writes, and OAuth endpoints.
- Dashboard APIs for bot guild channels/roles and member/ticket/application/support overview, guarded by Manage Server OAuth authorization.
- Per-guild settings change audit history.
- Maintenance loop finalizes expired polls (locks options and edits results) and releases timed jail entries if `expires_at` is set in `jailed_members`.
- Daily SQLite backups to `data/backups/`, retaining the latest seven. Backups and live DB are ignored by Git.
- Real publish endpoints for rules and support panels.

## Not deployable as a public website from this repository alone
A hosting provider/domain and valid Discord application secrets are required. No hosted URL is claimed. Set `PUBLIC_BASE_URL`, `DISCORD_REDIRECT_URI`, `BOT_INVITE_URL`, and `SUPPORT_INVITE_URL` in the hosting environment after deployment. The owner must upload the supplied project image before it can be used; no replacement image has been invented.

## Remaining major work
Multiple configurable ticket types, panel artwork/button styles and staff-role privacy; up to three independent application forms with typed fields and per-form channels; support attachment upload/case metadata creation without message-parsing; staff permissions and weekly reports/ratings; timed jail command setup and jail-room permissions; broad Anti-Nuke coverage, safe rollback and role-grant detection; XP images and configuration; rules channel permission locking; complete admin event logging; channel creation UI and human-confirmed room changes; backup restore/admin workflow; full end-to-end testing against a Discord test guild and public-host deployment. See feature list and permissions guidance in each module before real guild testing.

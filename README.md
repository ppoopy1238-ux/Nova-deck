# NOVADECK

A clean, minimal game platform foundation. This repository is a fresh NOVADECK project; the original `game-site` repository is left untouched.

## Included in this first transfer

- Minimal NOVADECK homepage with light/dark appearance.
- Cloudflare Worker backend adapted from Sublevel's reusable service logic:
  - Account registration (invite-code based), login, sessions, and current-user lookup.
  - Admin bootstrap, user administration, invite management, login history, audit logs, and site settings.
  - Maintenance mode with admin bypass.
  - Safe public-site browsing proxy and search routes.
  - Game asset hosting route that reads game packages from the existing `ppoopy1238-ux/slyr-games` repository.
  - Ephemeral WebSocket chat through a Durable Object.
- Fresh D1 schema and Cloudflare deployment configuration.

The old Sublevel page layout and its frontend have **not** been copied. NOVADECK will get its own interface and connect to these backend functions.

## Repository layout

- `index.html` — NOVADECK starting page.
- `assets/css/theme.css` — minimal light/dark theme.
- `assets/js/theme.js` — appearance preference controller.
- `cloudflare/worker.js` — API and backend routes.
- `cloudflare/schema.sql` — required D1 tables.
- `wrangler.toml` — Worker and D1/ Durable Object bindings.

## Cloudflare setup

1. Create a **new** Cloudflare D1 database named `novadeck-db`. Do not point NOVADECK at Sublevel's existing database.
2. Apply `cloudflare/schema.sql` to the new database using the D1 console or Wrangler.
3. Copy the new database ID into `wrangler.toml`.
4. Deploy the Worker from this repository with Wrangler.
5. Add these Worker secrets:
   - `SESSION_SECRET` — long, random secret (at least 32 random characters).
   - `ADMIN_USERNAME` — initial administrator username.
   - `ADMIN_PASSWORD` — initial administrator password (10+ characters).
6. Set the Worker variable `SITE_ORIGIN` to the exact NOVADECK website origin. Multiple allowed origins can be comma-separated.
7. Deploy, then check `/health`. The first successful login request initializes the bootstrap administrator if no admin exists.

After the first admin account is created, rotate/remove the bootstrap password secrets if desired. Keep `SESSION_SECRET` stable or existing sessions will stop validating.

## API routes transferred

- `GET /health`, `GET /status`
- `POST /auth/register`, `POST /auth/login`, `GET /auth/me`
- `GET /admin/overview`, `GET /admin/users`, `POST /admin/invites`, invite management routes, user status controls, audit and settings routes
- `GET /search`, `GET /browse`
- `GET /games/...`
- `GET /chat/connect` (WebSocket upgrade)

Registration requires an invitation code. The initial admin can create invite codes through the admin API.

## Important notes

- The game-serving route currently points at the existing `slyr-games` repository as the game asset source. It does not copy the game ZIP collection into this repository.
- The browsing proxy blocks local/private network destinations and restricts redirects.
- This is a backend transfer and visual foundation, not a fully completed game launcher. The next frontend phase will connect the NOVADECK game library, sign-in screen, admin area, and ZIP/HTML launcher to these routes.
- No Cloudflare deployment has been performed by this repository update.

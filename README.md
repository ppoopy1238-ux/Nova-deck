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
  - Persistent community chat, friend requests, and private messages stored in D1.
- Fresh D1 schema and Cloudflare deployment configuration.

The old Sublevel page layout and its frontend have **not** been copied. NOVADECK will get its own interface and connect to these backend functions.

## Repository layout

- `index.html` — NOVADECK starting page.
- `assets/css/theme.css` — minimal light/dark theme.
- `assets/js/theme.js` — appearance preference controller.
- `cloudflare/worker.js` — API and backend routes.
- `cloudflare/schema.sql` — complete D1 schema for new installations.
- `cloudflare/chat-migration.sql` — additive chat migration for an existing NOVADECK database.
- `wrangler.toml` — Worker and D1/ Durable Object bindings.

## Cloudflare setup

1. Create a **new** Cloudflare D1 database named `novadeck-db`. Do not point NOVADECK at Sublevel's existing database.
2. For a brand-new database, apply `cloudflare/schema.sql`. For the existing NOVADECK database, apply `cloudflare/chat-migration.sql` once; it adds chat tables without deleting accounts or settings.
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
- `GET /chat/bootstrap`, `GET /chat/users`, `POST /chat/friend-requests`, `POST /chat/friend-requests/:id/respond`, `POST /chat/dm/open`
- `GET/POST /chat/public/messages`, `GET/POST /chat/conversations/:id/messages`, `POST /chat/conversations/:id/read`
- `GET /chat/connect` (legacy WebSocket route; the new interface uses persistent D1-backed chat APIs)

Registration requires an invitation code. The initial admin can create invite codes through the admin API.

## Important notes

- The game-serving route currently points at the existing `slyr-games` repository as the game asset source. It does not copy the game ZIP collection into this repository.
- The browsing proxy blocks local/private network destinations and restricts redirects.
- This is a backend transfer and visual foundation, not a fully completed game launcher. The next frontend phase will connect the NOVADECK game library, sign-in screen, admin area, and ZIP/HTML launcher to these routes.
- No Cloudflare deployment has been performed by this repository update.

## Google Apps Script website

The repository now includes `Code.gs` and `Index.html` for the Google Apps Script-hosted version of NOVADECK.

### Create the Apps Script project

1. Open [Google Apps Script](https://script.google.com/) and create a new project.
2. Add a script file named `Code.gs` and copy the contents of this repository's `Code.gs`.
3. Add an HTML file named exactly `Index` (Apps Script will display it as `Index.html`) and copy the contents of this repository's `Index.html`.
4. Save the project.
5. Select **Deploy → New deployment → Web app**.
6. Set **Execute as** to **Me**. Set access to the audience you intend to allow, then deploy.
7. Open the generated Web app URL.

The Apps Script server makes requests to the NOVADECK Worker using `UrlFetchApp`. This avoids relying on browser CORS for the normal API calls. The browser stores the login session token in local storage; the server passes it to the Worker as a Bearer token. Do not share your Apps Script project with untrusted editors.

### Current Google Apps Script features

- Sign-in and invitation-code registration.
- User session check and sign-out.
- Game catalog discovered from the public `ppoopy1238-ux/slyr-games` GitHub repository.
- Game launch in a full-screen player through the NOVADECK Worker.
- Basic admin overview, account list, login activity, and invitation-code creation.
- Light/dark appearance preference and recently played list.

### Important deployment notes

- The Cloudflare Worker must be deployed and have its D1 database binding, schema, and `SESSION_SECRET` configured before authentication can work.
- The first administrator is bootstrapped during the first login using the Worker's `ADMIN_USERNAME` and `ADMIN_PASSWORD` secrets. Set those secrets in Cloudflare before signing in for the first time. Use a strong password.
- Registration requires an invitation code. The administrator can generate one from the Admin page after signing in.
- The game catalog currently lists games that have both a top-level HTML entry file and a compatible `sw.js` in their game folder. The Worker currently serves game files from `ports/` in `slyr-games`; it does not download ZIPs or unpack game archives.
- Changes committed to GitHub do not automatically update an existing Apps Script project unless you manually copy the updated files into Apps Script, or set up a separate sync workflow. Cloudflare's GitHub connection deploys the Worker, not the Apps Script web app.
- Chat is now available in the Google Apps Script interface: a persistent public room, username search, friend requests, private conversations, message history, and unread indicators. It refreshes periodically rather than using a live WebSocket; D1 is the permanent message store.

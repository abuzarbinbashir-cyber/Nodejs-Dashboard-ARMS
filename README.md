# ARMS Dashboard — Node.js backend

This replaces the old single-file, "pick ARMS_Data.db in the browser" version.
The server now reads the database directly off disk, and the login/admin
password is checked **on the server**, not in the browser — so it can't be
read out of the page's source code the way a client-side-only check could be.

## Setup

1. **Install dependencies**
   ```
   npm install
   ```

2. **Add your database**
   Put `ARMS_Data.db` in this same folder (next to `server.js`), or set
   `DB_PATH` in `.env` to point somewhere else.

3. **Configure**
   ```
   cp .env.example .env
   ```
   Then edit `.env` if you want to change the admin password, port, or
   session secret. Defaults match what you asked for:
   - Username: `User`
   - Password: `user`

4. **Run it**
   ```
   npm start
   ```
   Then open **http://localhost:3000** in a browser.

## How the login works

- Typing **`User`** reveals a password field. Enter the password from
  `.env` (default `user`) → full admin access: can view **any** AR or
  **All ARs** combined, and sees the Export CSV / Export All AR (Excel)
  buttons.
- Typing **`AR`** or **`ar`** (either case) → no password, goes straight to
  the AR picker → view that one AR's dashboard only. Export buttons are
  hidden. The server enforces this — even if someone edits the page's
  network requests, they cannot pull another AR's data; the session is
  pinned server-side to the AR they picked.

## What changed under the hood

- `db.js` holds every business rule that used to live in the browser's
  JavaScript: AR-name normalization (case/space/underscore-insensitive),
  the rule that `assigned_audits.AR` is authoritative (falls back to
  `trainer_info_sspa` only if that column doesn't exist), the "no audio"
  placeholder list, date-format normalization, and the AR + trainer_name +
  Date review-match rule. All of this is now enforced once, server-side.
- `routes/api.js` exposes:
  - `GET /api/ars` — public, just the AR name list (needed to populate the
    picker before login).
  - `GET /api/audits?ar=NAME` — the audit rows for one AR (or `ALL` for
    admins). For a restricted `ar` session, the AR is always taken from the
    session, never the query string.
  - `GET /api/all-ar-datasets` — admin-only, every AR's data in one
    response, used for the Excel export and for switching AR/All-ARs
    locally without extra round trips.
- `routes/auth.js` exposes `login-admin`, `login-ar`, `logout`, and
  `session` (so a page refresh doesn't force a re-login as long as the
  session cookie is still valid).
- `public/index.html` is the same look/feel and the same table/report/AR
  Logs/export logic as before — it just fetches data from the API instead
  of parsing the `.db` file in the browser with sql.js.
- **AR Logs** (the "which audios have I opened" checklist) is still saved
  in the browser's `localStorage`, per AR — that's a personal convenience
  feature, not sensitive data, so it didn't need to move to the server.

## Notes / honest limitations

- Sessions use Express's default in-memory session store, which is fine for
  a small internal tool run by a handful of people, but it resets if the
  server restarts (everyone gets logged out) and doesn't scale to multiple
  server processes. If this ever needs to run on a real multi-user
  production server, swap in `connect-sqlite3` or `connect-redis` for the
  session store — ask if you want that wired in.
- There's one shared admin password, not per-person accounts. If you need
  individual admin logins later, that's a bigger change (a real users
  table) — say the word and I'll build it.
- `better-sqlite3` is a native module — if `npm install` fails on your
  machine, it usually means you're missing build tools or are on an
  unsupported Node version; the error message from npm will say which.

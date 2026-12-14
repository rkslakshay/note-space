# NoteSpace

A full-stack notes app: rich-text notes with auto-save, folders, tags, search, pinning, archive, trash, image/PDF attachments, and light/dark themes.

**Stack:** React 19 + Vite + Tailwind CSS 4 + React Router + Axios + Tiptap · Node.js + Express 5 · PostgreSQL + Prisma 6 · bcrypt + JWT (httpOnly cookie)

## Local development

Requirements: Node.js 20+ and a running PostgreSQL server.

```bash
# 1. Backend
cd backend
npm install
cp .env.example .env        # then edit DATABASE_URL and JWT_SECRET
npx prisma migrate dev      # creates the database + tables
npm run dev                 # API on http://localhost:4000

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev                 # app on http://localhost:5173
```

Open http://localhost:5173 and create an account. The Vite dev server proxies `/api` to the backend, so the auth cookie stays same-origin.

## Environment variables (`backend/.env`)

The frontend has no environment variables: it always calls the API at the relative path `/api`, so the app and the API must be served from the same origin (in production the backend serves the built frontend itself, see below).

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | yes | `postgresql://USER:PASSWORD@HOST:5432/notespace?schema=public` (add `&sslmode=require` for managed databases) |
| `JWT_SECRET` | yes | Random string, at least 32 characters. Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Changing it signs everyone out |
| `NODE_ENV` | prod | `production` marks the session cookie `Secure`, enables HSTS and enforces the checks below |
| `CLIENT_ORIGIN` | prod | Public URL of the app, e.g. `https://notes.example.com` (no path). Used for CORS and the CSRF `Origin` check. In production it is required and must be `https` (plain `http` is only accepted for `localhost`) |
| `PORT` | no | HTTP port (default `4000`) |
| `TRUST_PROXY` | no | Number of reverse proxies in front of the app (default `0`). Set `1` behind nginx/Caddy/a load balancer so rate limiting sees real client IPs. Leave `0` if clients connect directly, or clients could fake their IP |
| `AUTH_RATE_LIMIT` | no | Login/register attempts per IP per 15 minutes, and password checks (change password, delete account) per user per 15 minutes (default `20`) |
| `LOGIN_ACCOUNT_LIMIT` | no | Login attempts per account (email) per 15 minutes, from any number of IPs; a successful login resets it (default `10`) |
| `MAIL_DRIVER` | no | `mailjet`, `console` (development: emails, including codes and reset links, printed in the server terminal), `none` (email features off: no two-step sign-in or password reset). Defaults: `console` in development, `none` in production. Production refuses `console` and the test-only `outbox` |
| `MAILJET_API_KEY`, `MAILJET_API_SECRET` | with Mailjet | API key pair from Mailjet (server-side only) |
| `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | with Mailjet | A sender address validated in Mailjet, and the name shown (default `NoteSpace`) |
| `EXPORT_RATE_LIMIT` | no | Data exports per user per hour (default `10`) |
| `UPLOAD_QUOTA_MB` | no | Attachment storage per user (default `500`) |
| `VERSION_RETENTION` | no | Versions kept per note; older ones are deleted when a new one is saved (default `50`) |
| `VERSION_INTERVAL_MINUTES` | no | During continuous editing, at most one automatic version per this many minutes (default `10`; `0` = every content change) |
| `UPLOAD_DIR` | no | Where attachments are stored (default `backend/uploads`); relative paths are resolved from `backend/` |
| `FRONTEND_DIST` | no | Built frontend to serve (default `../frontend/dist`) |
| `SERVE_FRONTEND` | no | `false` to serve the API only (when another server hosts `frontend/dist` on the same origin) |
| `BACKUP_DIR` | no | Default folder for `npm run backup` (default `backend/backups`) |
| `PG_BIN` | no | Folder containing `pg_dump`/`pg_restore` if they are not on `PATH` |
| `STORAGE_DRIVER` | no | `local` (default: `UPLOAD_DIR`) or `supabase` (private Supabase Storage bucket; required on Vercel) |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | with Supabase | Project URL and a secret (or legacy `service_role`) key. Server only |
| `SUPABASE_PUBLISHABLE_KEY` | with Supabase | Public by design: browsers send it with signed uploads. With the Data API off and Row Level Security on every table (migration `close_data_api`), it gives no access to the database |
| `SUPABASE_BUCKET` | no | Bucket name (default `attachments`) |
| `RATE_LIMIT_STORE` | no | `memory` (default in development) or `database` (default in production, required on Vercel): limits and export locks shared by every instance |
| `CRON_SECRET` | on Vercel | At least 16 characters; enables `GET /api/cron/maintenance` for Vercel Cron |
| `STORAGE_TOTAL_LIMIT_MB` | no | Cap on all attachments together (default `0` = none; `900` on Supabase Free) |
| `EXPORT_MAX_MB` | no | Largest export served (default `3072`; `250` on Vercel, where an export must finish in 300 s) |

The server validates its configuration at startup and exits with a clear message if something is wrong (missing or short `JWT_SECRET`, invalid `CLIENT_ORIGIN`, non-numeric limits, …). `.env` files are git-ignored; never commit them.

## Production deployment

The backend serves both the API (`/api/*`) and the built frontend from one Node process. Put it behind a TLS-terminating reverse proxy (nginx, Caddy, a PaaS load balancer).

### 1. Build and install

```bash
git clone <repo> notespace && cd notespace

# Frontend: build static files (dev tooling is only needed for this step)
cd frontend
npm ci                          # NODE_ENV must not be "production" here: that skips Vite and the build fails
npm run build                   # → frontend/dist

# Backend: runtime dependencies only (Prisma CLI is a runtime dependency, needed for migrations)
cd ../backend
npm ci --omit=dev               # also runs "prisma generate"
```

### 2. Configure

Create `backend/.env` (permissions `600`, owned by the service user):

```bash
NODE_ENV=production
DATABASE_URL="postgresql://notespace:STRONG_PASSWORD@db-host:5432/notespace?schema=public"
JWT_SECRET="<output of the generate command above>"
CLIENT_ORIGIN="https://notes.example.com"
TRUST_PROXY=1
PORT=4000
UPLOAD_DIR=/var/lib/notespace/uploads
```

Use a dedicated database user that owns the `notespace` database; it does not need superuser rights.

### 3. Migrate and start

```bash
cd backend
npx prisma migrate deploy       # applies pending migrations; never drops data or creates new migrations
npm start                       # node src/index.js
curl -s http://localhost:4000/api/health   # {"ok":true} when the app and database are up
```

Run `npx prisma migrate deploy` on every release before starting the new version. Do **not** run `prisma migrate dev` or `prisma migrate reset` against production.

### 4. Keep it running

Example systemd unit (`/etc/systemd/system/notespace.service`):

```ini
[Unit]
Description=NoteSpace
After=network.target

[Service]
User=notespace
WorkingDirectory=/opt/notespace/backend
ExecStart=/usr/bin/node src/index.js
Restart=on-failure
# backend/.env is loaded automatically; EnvironmentFile works too.

[Install]
WantedBy=multi-user.target
```

The server shuts down gracefully on `SIGTERM` (finishes in-flight requests).

### 5. Reverse proxy (TLS)

Minimal nginx server block:

```nginx
server {
  listen 443 ssl;
  server_name notes.example.com;
  # ssl_certificate / ssl_certificate_key ...
  client_max_body_size 12m;          # uploads are limited to 10 MB by the app
  gzip on;                           # the app doesn't compress responses itself
  gzip_types text/css application/javascript application/json image/svg+xml;

  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  # Data exports are long streaming downloads: don't buffer them or time them out.
  location = /api/account/export {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
  }
}
```

With exactly one proxy in front, set `TRUST_PROXY=1`; the server logs a warning if it sees forwarded requests without it. Caddy (`encode gzip` and `reverse_proxy 127.0.0.1:4000`) works the same way.

### What the production server does

- `/assets/*` (hashed build files) are cached for a year; `index.html` is always revalidated, so new releases are picked up immediately.
- Unknown non-API paths return `index.html` (client-side routing); unknown `/api` paths return JSON errors.
- Pages get a Content-Security-Policy (no inline or third-party scripts or styles; fonts are self-hosted), plus `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` and HSTS (when `CLIENT_ORIGIN` is https).
- The session cookie is `HttpOnly`, `SameSite=Lax` and, in production, `Secure`.
- Each API request writes one JSON line to stdout (time, method, path, status, duration; never query strings, bodies or cookies), and errors go to stderr. Collect them with your process manager (`journalctl -u notespace`). When the database is down, API requests answer `503` and `/api/health` reports it.

### Release checklist

NoteSpace has not been deployed anywhere by this repository's tooling; these are the steps to do it.

1. Provision: a Linux host or PaaS with Node 20.19+ or 22.12+ (developed on Node 24), PostgreSQL (developed on 18; `pg_dump` must be at least the server's major version), a persistent disk for `UPLOAD_DIR` and a domain with TLS.
2. Create the database user and database, and `backend/.env` as in step 2 (generate a new `JWT_SECRET`).
3. Build and install (step 1), then `npx prisma migrate deploy` and `npx prisma migrate status`.
4. Start under systemd or similar (step 4), and put the proxy in front (step 5).
5. Verify: `https://your-domain/api/health` returns `{"ok":true}`; register, create a note, upload an image, export, and confirm the session cookie is `Secure`.
6. Schedule `npm run backup` (database and attachments), copy backups off the host, and do one test restore into a scratch database.
7. Add an uptime check on `/api/health` and decide how long logs and backups are kept.
8. Register your own account, then consider whether open registration is what you want: there is no invitation system.

On every later release: back up, deploy the code, `npx prisma migrate deploy`, restart, check `/api/health`.

## Email: two-step sign-in and password recovery

**What users get.**

- **Registration needs no email verification.** A new account is signed in and usable immediately; NoteSpace never asks anyone to confirm their address.
- **Forgot password.** The login page links to *Forgot password?*: enter the account's email and, if an account uses it, a link to choose a new password is emailed. The link works once and expires after 30 minutes. After a reset every device is signed out and the user logs in again with the new password; they are not signed in automatically.
- **Optional two-step sign-in** (*Settings → Security*): after the password, a 6-digit code is emailed and only then is a session issued. Turning it on sends a code to the account's address first, so it only works if that inbox can receive it, and shows **10 recovery codes** once, for when email can't be received.
- The same page lists **where you're signed in** (per-session sign-out and "sign out everywhere else") and **recent security activity** (sign-ins, failed attempts, code use, password resets, changes).
- The email address can't be changed (that would need confirming the new address, which NoteSpace deliberately doesn't do). There is no SMS or phone verification: no SMS provider offers a lasting free tier.

Email is used only for two-step sign-in codes, reset links and security notices (a notice after each password reset).

**How it is protected.**

| Protection | Detail |
| --- | --- |
| Reset requests | The same answer (`202`, identical body) whether or not the address has an account, always after the same fixed delay (1 s; slower sending carries on after the reply, see "Serverless email delivery" below), so neither the reply nor its timing reveals which addresses are registered. Limits, counted for unregistered addresses too and stored in the shared database: 3 links an hour per address **from one IP**, so someone hammering an address only uses up their own allowance; 10 an hour per address in total, which caps mail to one inbox from any number of IPs; and a separate 3 an hour from any browser that has signed in to that account before (an httpOnly `ns_device` cookie holding an HMAC of the address), so the owner can still get a link while others have used up the total. Plus the per-IP limit across all addresses |
| Reset links | 256 random bits in the URL fragment (`/reset-password#token=…`), so the token never reaches a server log, proxy or `Referer`; the page removes it from the address bar. Only an HMAC (keyed from `JWT_SECRET`) is stored. 30 minutes, one use; a newer link replaces older ones |
| Using a link | One transaction holding the account row locked: the link is marked used by a conditional update (unused and unexpired), so of simultaneous uses exactly one wins, and two different links can't both succeed. It then invalidates every reset link, bumps the token version (every signed-in token dies), ends every listed session and any half-finished two-step sign-in. The reset browser's cookie is cleared too |
| Password changes | Changing the password in settings also invalidates outstanding reset links and half-finished two-step sign-ins |
| Codes | 6 digits from a cryptographic RNG; only an HMAC (keyed from `JWT_SECRET`, bound to the challenge id) is stored; expire after 10 minutes; one use |
| Guessing | 5 tries per code, counted in the same atomic update that checks the code is still open, so parallel guesses get no extra tries; per-IP and per-account limits on top |
| Resending | One code a minute, five per challenge, ten emails an hour per account; a new code invalidates the previous one |
| Login binding | Between the password and the code, the login is tied to the browser by an httpOnly, `SameSite=Strict` cookie (`ns_mfa`, path `/api/auth`); the code alone is useless elsewhere. No session cookie exists until the second step succeeds |
| Replay | Using a code is a single conditional update; of several simultaneous correct submissions exactly one succeeds |
| Recovery codes | 10 × 10 characters (~50 bits each), stored as HMACs, single-use, regenerated only after password + emailed code |
| Sensitive changes | Turning two-step sign-in on or off and new recovery codes need the password **and** a fresh emailed code (or, to turn it off without email access, the password and a recovery code) |
| Sessions | Each sign-in is listed (device from the user agent, last active); ending one revokes its token immediately; "sign out everywhere else" also ends sessions from before the list existed |
| History | Event type, time and device only: never passwords, codes, recovery codes or tokens. Kept 180 days |
| Logs | Production refuses the `console` and `outbox` mail drivers, so codes and links are never printed or filed; delivery failures are logged without the code or link. Failed logins are recorded without delaying the answer, so existing accounts don't answer slower |

**Two things to understand about email in NoteSpace.**

- **Addresses are never verified.** Anyone can register with any address, including one they don't own. Codes and reset links for that account then go to whoever really owns the address, who could take the account over with a reset. An address that is already registered can't be registered again, so a typo at sign-up means the user won't get reset links or codes. Users should register with an address they control. This is a deliberate choice: NoteSpace never sends a confirmation email.
- **The inbox is one factor, not two.** Two-step sign-in sends its codes to the same inbox that receives password-reset links. Someone who controls a user's email can reset the password and then pass two-step sign-in. Two-step sign-in protects against a leaked or guessed password; it does not protect against a compromised mailbox. Recovery codes are the only way in that does not depend on the inbox.

**Serverless email delivery.** On Vercel a function may be stopped once it has responded, so an unawaited promise is not guaranteed to finish. The forgot-password reply waits a fixed 1 second while the email is sent; if the provider is slower, the sending is registered with Vercel's `waitUntil` (the documented way to keep the function alive until a promise settles, within the function's time limit), through the same request context the `@vercel/functions` package uses. If that context is missing, the email is sent before the reply instead (slower, never lost). The post-reset notice and two-step codes are sent before the reply. `tests/deploy.test.mjs` runs each of these in a process that exits as soon as the response is sent.

**Setting up Mailjet (free plan: 6,000 emails a month, 200 a day, no card).**

1. Create a free account at mailjet.com.
2. In *Account settings → Senders & domains*, add and validate the address emails will come from (Mailjet sends it a confirmation link). With your own domain, also add its SPF and DKIM records there; that is what keeps emails out of spam folders.
3. In *Account settings → API keys*, copy the API key and secret key.
4. Set `MAIL_DRIVER=mailjet`, `MAILJET_API_KEY`, `MAILJET_API_SECRET`, `MAIL_FROM_EMAIL` (the validated sender) and optionally `MAIL_FROM_NAME`, on the server or in Vercel. Never in the frontend. `CLIENT_ORIGIN` must be the app's public URL: reset links point there.
5. Use *Forgot password?* on a test account and check the link arrives (and where: inbox or spam).

Limits and caveats: 200 emails a day covers sign-ins and resets for a small group; when exceeded, emails can't be sent until the next day (users with recovery codes can still sign in; reset requests still get the same answer but no email). Without a domain of your own, the sender is a single validated address: Mailjet warns that mail "From" a domain with a strict DMARC policy (it names Yahoo and AOL) bounces or lands in spam, and free webmail senders in general may be filtered, so test delivery before relying on it. Mailjet's free plan may add Mailjet branding to emails.

**Without email** (`MAIL_DRIVER=none`, the production default): registration and sign-in work as before; *Forgot password?* explains that resets aren't available on this server (a `503`, the same for every address); two-step sign-in is shown as unavailable; nothing pretends to send.

## Free deployment (Vercel + Supabase)

NoteSpace can run for $0 a month on free tiers: **Vercel Hobby** serves the frontend from its CDN and the API as one serverless function, and **Supabase Free** provides PostgreSQL and a private Storage bucket for attachments. Nothing has been deployed by this repository's tooling; the steps below are what is needed. The single-server setup above keeps working unchanged.

```
browser ──HTTPS──> Vercel CDN: frontend/dist (static)
        └──/api──> Vercel Function: api/index.js = the same Express app (no app.listen)
                     ├── Supabase PostgreSQL (transaction pooler, port 6543)
                     └── Supabase Storage, private bucket (secret key, server only)
browser ──uploads──> one-time signed upload URL (file goes straight to storage)
browser ──downloads─> 302 to a signed URL valid for 10 minutes, after the API checks ownership
Vercel Cron (daily) ──> /api/cron/maintenance (orphaned uploads, expired counters and tokens)
```

**What changes on Vercel, and why**

| Concern | Single server | Vercel |
| --- | --- | --- |
| Attachments | `backend/uploads` | Private Supabase bucket (`STORAGE_DRIVER=supabase`); the app refuses to start on Vercel with local storage, since function disks are temporary |
| Uploads | Browser PUTs to this server | Browser PUTs to a signed storage URL, then the API verifies size and file signature before recording it (request bodies on Vercel are limited to 4.5 MB) |
| Downloads | Streamed by the server | Ownership check, then redirect to a short-lived signed URL |
| Rate limits, export locks | In memory | Shared `RateLimit` table (`RATE_LIMIT_STORE=database`, enforced on Vercel), so every instance applies the same limits |
| Housekeeping | Timer in the server | Vercel Cron, once a day (`CRON_SECRET`) |
| Export | Streams for as long as needed | Streams, but must finish within 300 seconds: keep `EXPORT_MAX_MB` modest |
| Security headers | Set by Express | `vercel.json` for pages, Express for the API |

**Free-tier limits** (from the providers' pages, November 2026; check them again before relying on them)

| Service | Limit | What NoteSpace does about it |
| --- | --- | --- |
| Vercel Hobby | 300 s per function; 4.5 MB request bodies (responses unlimited when streamed); 1M invocations, 4 CPU-hours, 100 GB data transfer per month; cron at most daily; usage over the limits pauses the feature for 30 days, it is not charged | Direct uploads, streamed exports, `EXPORT_MAX_MB`, daily cron |
| Vercel Hobby use | Check Vercel's fair-use guidelines: Hobby is generally meant for personal projects (not verified for this README) | Use a paid plan if your use is commercial |
| Supabase Free database | 500 MB | Version retention and quotas; watch usage in the dashboard |
| Supabase Free storage | 1 GB, 50 MB per file, 5 GB egress a month | `STORAGE_TOTAL_LIMIT_MB=900`, `UPLOAD_QUOTA_MB`, 10 MB files, 5-minute browser caching of downloads |
| Supabase Free pausing | Projects pause after a week of inactivity | Whether the daily cron's queries count as activity isn't documented; if the project is paused, resume it in the dashboard |
| Mailjet Free | 6,000 emails a month, 200 a day, validated sender required | Codes are only sent when needed; resend and per-account limits |
| Supabase Free backups | None | Your own backups: `npm run backup` (database and files) from your computer |
| Cold starts | Functions and the database may need a moment after idle periods | None needed; the first request after a quiet period is slower |

Neon's free PostgreSQL is a reasonable alternative for the database (1 GB, never pauses, 6-hour point-in-time restore) and works with the same code through its pooled URL, but it has no file storage, so Supabase would still be needed for attachments.

**Deployment steps** (each needs your own accounts; nothing here costs money on the free plans)

1. Supabase: create a free project (pick the region nearest your users). From *Connect*, copy the **transaction pooler** URL (port 6543) and the **session pooler** URL (port 5432). From *Project Settings → API keys*, copy a **secret key** and the **publishable key**.
   Turn off the Data API (*Project Settings → Data API*): NoteSpace only uses Prisma. Migration `close_data_api` also enables Row Level Security on every table, so the publishable key can't read the database even if the Data API is on. Run the migrations as the same `postgres` user the app connects with.
2. From your computer, apply the migrations through the session pooler (Prisma's migrations can't run through the transaction pooler):
   ```bash
   cd backend
   DATABASE_URL="<session pooler URL>" npx prisma migrate deploy
   DATABASE_URL="<session pooler URL>" npx prisma migrate status
   ```
3. Create the private bucket: `STORAGE_DRIVER=supabase SUPABASE_URL=... SUPABASE_SECRET_KEY=... node scripts/storage-setup.mjs` (private, 10 MB per file, images and PDFs only; safe to re-run).
4. Vercel: import the Git repository as a new project with the **repository root** as the root directory (`vercel.json` sets the install, build and output). Add the variables from `vercel.env.example` as Production variables, with a new `JWT_SECRET` and `CRON_SECRET`.
5. Deploy, then set `CLIENT_ORIGIN` to the production URL and redeploy. Use the production URL: preview deployments have other URLs, and the CSRF check rejects their writes.
6. Verify: `/api/health` returns `{"ok":true}` (503 "Database not set up for NoteSpace" means missing migrations or a database user that can't see the tables); register, upload an image and a PDF, download them, export, and check in Supabase that the bucket is private and the Security Advisor reports no table without RLS.
7. Back up regularly from your computer: `STORAGE_DRIVER=supabase SUPABASE_URL=... SUPABASE_SECRET_KEY=... DATABASE_URL="<session pooler URL>" npm run backup` (needs the PostgreSQL client tools, version 17 or later).

Connection notes: the transaction pooler needs `pgbouncer=true` (Prisma then avoids prepared statements). `connection_limit=3` keeps each function instance to a few connections; the app's transactions were tested with a limit of one.

The full checklists (environment variables, Supabase, Vercel, Mailjet) and what has and hasn't been tested against real services are in [docs/deployment.md](docs/deployment.md).

## Database

```bash
cd backend
npx prisma migrate deploy       # production: apply migrations
npx prisma migrate status       # show applied/pending migrations
npx prisma migrate dev          # development only: create a migration after editing schema.prisma
npx prisma studio               # browse data (development)
```

Migrations live in `backend/prisma/migrations` and must be committed. Back up before applying one. Expired revoked-token rows are purged automatically every 6 hours.

### Removing test accounts

`npm run cleanup:test-data` deletes accounts that match **explicit** email domains or addresses, with all their notes, folders, tags and attachment files. It is a dry run unless `--confirm` is given, it matches nothing without criteria, and it refuses to delete when `NODE_ENV=production` unless `--allow-production` is also given. Back up first.

```bash
cd backend
npm run cleanup:test-data -- --domain t.dev --domain notespace.test             # preview only
npm run cleanup:test-data -- --domain t.dev --domain notespace.test --confirm   # delete
npm run cleanup:test-data -- --email someone@example.com --confirm
```

## Backup and restore

Backups need the PostgreSQL client tools (`pg_dump`, `pg_restore`) on `PATH`, or `PG_BIN` set to their folder. The scripts read `DATABASE_URL` (and `UPLOAD_DIR`) from `backend/.env` and pass credentials to the tools through environment variables only, so passwords never appear on the command line, in process lists or in the backup files.

### Back up

```bash
cd backend
npm run backup                          # → backend/backups/notespace-<timestamp>/
npm run backup -- /mnt/backups          # or a custom folder (or set BACKUP_DIR)
```

Each backup folder contains `database.dump` (pg_dump custom format, schema + data, including migration history), `uploads/` (copy of all attachment files) and `manifest.json`. Folders are created with owner-only permissions. Store copies off the server and restrict access: they contain all user data.

Schedule it, e.g. nightly with cron (and prune old folders yourself):

```cron
30 2 * * * cd /opt/notespace/backend && npm run backup -- /mnt/backups >> /var/log/notespace-backup.log 2>&1
```

### Restore

1. Stop the app.
2. Point `backend/.env` at the database to restore into (it can be a new, empty database).
3. Preview, then restore:

```bash
cd backend
npm run restore -- backups/notespace-<timestamp>              # dry run: shows source and target only
npm run restore -- backups/notespace-<timestamp> --confirm    # restore
npx prisma migrate deploy                                     # apply migrations newer than the backup
npm start
```

The database restore **replaces** the NoteSpace tables in the target database with the backup's contents (single transaction: it either fully succeeds or changes nothing). Attachment files are copied into `UPLOAD_DIR` without overwriting files that already exist.

Manual equivalent: `pg_restore --clean --if-exists --no-owner --dbname <db> database.dump` and copy `uploads/*` into `UPLOAD_DIR`.

## Tests

The API test suites run against live servers and create throwaway users (`@t.dev`) in the database. Run them against a development or scratch database, never production; remove the accounts afterwards with the cleanup script.

```bash
cd backend
AUTH_RATE_LIMIT=1000 npm start                                            # terminal 1 (suites register many users)
PORT=4100 TRUST_PROXY=1 AUTH_RATE_LIMIT=3 UPLOAD_QUOTA_MB=0.02 npm start  # terminal 2 (tiny limits for rate-limit/quota tests)
PORT=4200 AUTH_RATE_LIMIT=1000 VERSION_INTERVAL_MINUTES=0 VERSION_RETENTION=5 npm start  # terminal 3 (version tests)
npm test                                                                  # terminal 4
npm run test:versions
npm run test:account                                                      # starts its own servers (ports 4410-4413); needs Node 22+ and no server on those ports
```

- `tests/api.test.mjs` – features and cross-user isolation.
- `tests/security.test.mjs` – JWT tampering, token revocation, CSRF, injection, IDOR on every resource, upload validation, quotas, rate limits, concurrency, pagination.
- `tests/versions.test.mjs` – version history: snapshots, duplicates, interval, listing, isolation, auth, validation, restore, concurrency races, retention, Trash and permanent deletion.
- `tests/account.test.mjs` – profile, password change, session invalidation, preferences, export (contents, integrity, isolation, safe file names, secrets, limits), account deletion (cascade, file cleanup, other users, simultaneous uploads), orphan cleanup, database failure. It uses a temporary upload folder, and deletes most of the accounts it creates.
- `tests/mfa.test.mjs` – registration without email verification (no code, no email, removed endpoints gone), two-step sign-in, recovery codes, sessions and security history: expiry, reuse, replay, brute force, parallel guessing, resend limits, login binding, isolation, CSRF, configuration guards, a server without email, and production serverless instances sending through the real Mailjet driver to a local stand-in for Mailjet's Send API (codes are read from a test outbox or the stand-in, never printed). Run with `npm run test:mfa` (ports 4460-4466).
- `tests/passwordReset.test.mjs` – password recovery: identical, fixed-time answers for registered and unregistered addresses, hashed 256-bit single-use links in the URL fragment, expiry, newer links replacing older ones, invalid passwords, replay, five simultaneous uses of one link and two links used at once, sign-out everywhere (token version, session list, the resetting browser), outstanding links and half-finished two-step sign-ins invalidated, two-step sign-in still required afterwards, password changes invalidating links, isolation, per-address, per-address-and-IP, per-IP and known-device limits shared across instances (with spoofed client IPs), CSRF, a server without email, Mailjet refusing, and no token or password in any log; plus registration without verification and accounts created before it. Run with `npm run test:reset` (ports 4470-4477).
- `tests/deploy.test.mjs` – production readiness through the serverless handler: email delivery when the function ends right after responding (with `waitUntil`, without a request context, and a control where nothing is kept alive), slow and failing providers, cold starts, 60 concurrent requests on one instance with pooled connections reused, rate limits surviving a restart, storage isolation between accounts and a private bucket, account deletion clearing storage, production error bodies, database outage, the startup guard matrix (no secrets printed), Row Level Security on every table (a role with grants but no bypass sees nothing; the health check catches it), and secrets in the built frontend. Needs `frontend/dist`. Run with `npm run test:deploy` (ports 4480-4489).
- `tests/serverless.test.mjs` – the Vercel entry point and configuration guards, direct uploads and signed downloads against a local stand-in for Supabase Storage (`tests/helpers/fakeSupabaseStorage.mjs`, written from Supabase's documented REST contract), token tampering and expiry, storage failures, quotas, export from object storage, limits and export locks shared across instances, the maintenance cron, a one-connection pool and database failure. Run with `npm run test:serverless` (ports 4450-4459).
- `tests/demo.test.mjs` – demo accounts against a live server (after `npm run demo:seed`): everything a visitor must not do, isolation, two visitors on one note, size limits, reset during use. `API_URL=… npm run test:demo`.
- `tests/demoReset.test.mjs` – the demo reset on the development database: idempotent, removes visitor data and files, ends sessions, leaves an ordinary account byte-for-byte unchanged. `npm run test:demo-reset`.
- `tests/daily.test.mjs` – daily notes: one per day under concurrent opens, date validation, ranges, isolation, Trash. `API_URL=… npm run test:daily`.
- `tests/production.test.mjs` – production server behaviour (static serving, caching, CSP, Secure cookie, CORS, startup validation). Start a server with `NODE_ENV=production CLIENT_ORIGIN=http://localhost:4300 PORT=4300` after building the frontend, then run `API_URL=http://localhost:4300/api CLIENT_ORIGIN=http://localhost:4300 npm run test:production`.

## Features

- **Landing page** – `/` for visitors (the dashboard when signed in; `/welcome` shows the landing page to anyone), with working demos of the real editor, search and version history on sample data. `/privacy` and `/terms` describe what the software does with data; whoever operates a public server should review them and add contact details.

- **Auth** – register, log in, log out; bcrypt (cost 12) password hashing; HS256 JWT in an httpOnly, SameSite=Lax cookie, revoked server-side on logout; rate-limited auth endpoints; protected routes on client and server.
- **Settings** – display name; change password (signs out other devices); theme and default notes display, saved to the account; data export; account deletion.
- **Data export** – one ZIP with everything you own (see below).
- **Dashboard** – greeting, note/folder/pinned/tag counts, pinned and recently modified notes, quick create, search.
- **Editor** – Tiptap with bold, italic, underline, strikethrough, inline code, H1–H3, bullet/numbered lists, checklists, quotes, dividers, links and images (toolbar, paste or drag-and-drop). Formatting is stored as HTML and restored exactly.
- **Auto-save** – 800 ms debounce, *Saving… / Saved / Save failed* status, automatic retry. Requests are serialized (only one in flight; newer edits are queued) and each save carries a revision number the server checks, so an older request can never overwrite newer text. Pending edits are flushed when you leave the page, close the tab or log out. If the session ends with edits unsaved, they are kept in that browser tab and offered for restoring after you log back in.
- **Organisation** – folders (create, rename, recolor, delete; notes are kept as unfiled), multi-tag notes with inline tag creation, pin/unpin, archive/unarchive, move between folders.
- **Selection and bulk actions** – tick notes (or use *Select*, which also works on touch screens), Shift+click for a range, Ctrl/Cmd+A for all loaded notes; then pin, archive, move to a folder or move to Trash together (restore or delete forever in Trash), with Undo where it applies. Notes can also be dragged onto a folder in the sidebar.
- **Focus mode and shortcuts** – Ctrl/Cmd+. hides everything but the writing column; Ctrl/Cmd+S saves immediately; `?` lists every keyboard shortcut. The editor shows word count and reading time.
- **Lists** – grid or list view, grouped by recency, filter by folder and tag, sort; loads more as you scroll (60 at a time, with a *Load more* fallback). Right-click a note for its actions.
- **Search** – case-insensitive, literal (`%` and `_` are not wildcards) across titles, note text and tag names (`Ctrl/Cmd + K` opens the command palette; the search page has the full results).
- **Daily notes** – one note per day (`/daily`): a month calendar with dots on days that have a note, previous/next day, keyboard navigation, and *Today’s note* on the dashboard. The day is the browser’s local date; the database guarantees one note per user and day.
- **Templates** – meeting notes, lecture notes, daily journal, project plan, reading notes and weekly review; each starts a new note (nothing existing is changed).
- **Markdown export** – *Download as Markdown* in a note’s menu converts it in the browser (headings, lists, checklists, quotes, code, links).
- **Demo accounts** – optional shared accounts shown on the sign-in page (`DEMO_ACCOUNTS`, on by default in development, off in production). Their credentials are public, so the server locks their password, profile, two-step sign-in, other visitors’ sessions and deletion, caps their size, refuses stale saves, and resets them daily. See `docs/phase-7-demo-audit.md`.
- **Version history** – earlier versions of each note are saved automatically and can be previewed, compared with the current note and restored (see below).
- **Trash** – soft delete, restore, permanent delete, empty trash (also removes attachment files from disk).
- **Attachments** – PNG, JPEG, GIF, WebP and PDF up to 10 MB, per-user quota. Type is checked by MIME type and file signature; files get random names and are served only to their owner.
- **UI** – light/dark mode (remembers your choice), responsive layout with a mobile drawer, toasts, confirmation dialogs, loading and empty states.

## Version history

**What is saved.** When a save changes a note's title or content, the server first stores the state being replaced (title + full Tiptap HTML) as a version. To capture meaningful edits rather than keystrokes:

- identical saves, metadata changes (pin, folder, tags, archive) and blank notes create no version;
- a version identical to the newest one is never stored twice;
- during continuous editing at most one version is stored per `VERSION_INTERVAL_MINUTES` (default 10), which keeps the state from before each editing session.

**Retention.** Each note keeps its newest `VERSION_RETENTION` versions (default 50); older ones are deleted in the same transaction that adds a new version. Cleanup is scoped to that note and its owner, and never touches the note itself. Versions survive Trash and are deleted with the note when it is deleted permanently (or with the account).

**Restoring.** Open a note, then the history icon (or ⋯ → Version history). Pick a version to see a read-only preview or the line-by-line changes compared with the current note, then *Restore this version*. Before restoring, the app saves any pending edits, and the server:

1. locks the note row and checks the `baseRevision` sent by the client — if the note changed elsewhere it returns 409 and changes nothing;
2. saves the current state as a new version (so a restore can be undone);
3. replaces the title and content and bumps the revision.

Every title/content write (auto-save and restore) takes the same row lock and revision check, so concurrent saves and restores can never both apply. A database foreign key on `(noteId, userId)` guarantees a version always belongs to its note's owner.

## Data export

*Settings → Your data* downloads `notespace-export-<date>.zip`:

```
notespace-export/
  manifest.json     # format version, account, counts, attachments that couldn't be included
  notes.json        # all notes, including archived and Trash: HTML content, folderId, tagIds, timestamps, attachments
  folders.json
  tags.json
  versions.json     # version history; noteId links each version to its note
  attachments/      # original files, named <attachment id>-<safe name>; notes.json gives each file's path
```

The archive is streamed: notes are read in pages and files one at a time, so memory use stays bounded (a 450 MB export added about 160 MB to the server's memory). Each query selects its fields explicitly and is scoped to the signed-in user, so hashes, tokens and internal file names can't be included. If an export fails midway the connection is cut, and the result is visibly not a valid ZIP.

Limits: one export at a time per user, three at a time per server, `EXPORT_RATE_LIMIT` per hour, and about 3 GB or 60,000 attachments per archive (the ZIP writer doesn't use ZIP64); larger accounts get a clear refusal instead of a broken file. There is no import yet. Notes edited while an export runs may or may not include the edit.

## Design system

**Identity: "warm paper".** Warm neutral surfaces, one burnt-orange accent, note content set in an editorial serif (Newsreader) and interface chrome in Inter. The app frame is a quiet sidebar with a single raised sheet holding the current page, so every screen shares one structure: top bar (breadcrumbs, contextual actions, New note), then page content.

**Tokens** live in `frontend/src/index.css`, defined once for light and once for dark, so components never need `dark:` overrides:

| Group | Tokens |
| --- | --- |
| Colour | `sidebar`, `sidebar-hover`, `canvas`, `surface`, `surface-2`, `surface-3`, `line`, `line-strong`, `fg`, `fg-2`, `fg-3`, `fg-4`, `accent` (+`hover`, `text`, `soft`, `fg`), `danger`, `success`, `warning` (+`soft`, `text`), `scrim`. Text pairs meet WCAG AA in both themes |
| Typography | `font-sans`, `font-serif`; roles `title-page`, `title-note`, `label-section`; UI 12–14 px, editor body 17 px, note titles 30–42 px |
| Radius | `rounded-control` 8 px, `rounded-card` 12 px, `rounded-dialog` 16 px |
| Shadow | `shadow-xs`, `-sm`, `-md`, `-lg`, `-sheet` |
| Motion | 120–200 ms, decelerating (`animate-pop-in`, `-menu-in`, `-toast-in`, …); all disabled under `prefers-reduced-motion` |

**UI kit** (`frontend/src/components/ui`, imported from `components/ui`): `Button`, `IconButton` (always named, always has a tooltip), `Tooltip`, `Menu` / `MenuItem` / `MenuLabel` / `MenuSeparator`, `ContextMenu` + `useContextMenu`, `Modal` / `DialogHeader` / `DialogFooter`, `Field`, `Badge`, `TagBadge`, `FolderDot`, `Highlight`, `Logo`, `Notice`, `EmptyState`, `Spinner`, `PageLoader`, `NoteGridSkeleton`, `NoteListSkeleton`. Menus, tooltips and dialogs render in portals with fixed positioning, so they are never clipped and stay on screen at any width. Low-level CSS primitives (`btn`, `icon-btn`, `input`, `card`, `kbd`, `skeleton`) sit underneath in `index.css`.

**Shell components:** `AppLayout`, `Sidebar` (full, icon rail when collapsed, mobile drawer), `TopBar`, `CommandPalette`.

**Keyboard:** `Ctrl/Cmd + K` command palette (search notes, jump anywhere, run actions), `Ctrl/Cmd + \` collapse the sidebar, arrow keys / Home / End / Escape in menus and lists, Tab-trapped dialogs that return focus to their opener, right-click context menu on notes, and a "Skip to content" link.

Before/after screenshots are in `docs/ui/` (`saas-before`, `saas-after` for the latest redesign).

## Security notes

- User identity comes only from the verified JWT; every query is scoped by `userId`, and any folder/tag IDs sent by the client are verified to belong to the user.
- Request bodies, params and queries are validated with zod (unknown fields are stripped); errors use a consistent `{ error, details? }` JSON shape and never expose internal messages.
- CSRF: SameSite=Lax cookie plus an `Origin` check on every non-GET request; the export (a GET) also refuses cross-site navigations through `Sec-Fetch-Site`.
- Sessions: a token stops working when it is logged out (its id is revoked), when the password changes (per-user `tokenVersion`, which signs out every device) or when the account is deleted.
- Account changes: changing the password or deleting the account needs the current password, and those checks are rate limited per account. Changing the email address needs the password and a code sent to the new address.
- Account deletion runs in one transaction with the user row locked, so a simultaneous upload can't leave anything behind. Files are removed after the commit; if that fails or the server stops first, they are logged and `npm run cleanup:orphan-files` finds them (dry run unless `--confirm`). Deleted data remains in existing backups until those expire.
- Note HTML is rendered only through the Tiptap schema, which drops scripts, event handlers, iframes, styles and `javascript:` links; image sources are limited to attachment URLs, http(s) and raster `data:` images. The API stores note HTML as written, so any other client that renders it must sanitize it.
- Attachments are served with `nosniff`, the stored MIME type and `Cache-Control: private, no-cache` (revalidated on every use, so access is always re-checked). SVG/HTML uploads are rejected.

## Project structure

```
backend/
  prisma/schema.prisma        # User, Note, NoteVersion, Folder, Tag, NoteTag, Attachment, RevokedToken
  prisma/migrations/
  src/
    index.js, app.js, config.js
    routes/index.js           # all REST routes + validation schemas
    controllers/              # auth, account, export, notes, versions, folders, tags, attachments, dashboard
    services/noteService.js   # ownership checks, search text, purge helpers
    middleware/               # auth, validate, upload, rateLimit, error
    lib/                      # prisma client, HttpError, streaming ZIP writer, shared limit store, upload tokens
    storage/                  # attachment storage: local disk or Supabase Storage (same interface)
  scripts/                    # backup, restore, storage-setup, cleanup-test-data, cleanup-orphan-files
  tests/                      # api, security, versions, account, production suites
  uploads/                    # stored attachments (git-ignored)
frontend/
  public/                     # favicon, theme-init.js
  src/
    api/client.js             # axios instance + API helpers
    context/                  # Auth, Theme, UI (toasts/confirm), Workspace (folders/tags), Layout (shell actions)
    hooks/                    # useAutoSave, useNoteActions, useCreateNote
    components/ui/            # shared UI kit: Button, IconButton, Tooltip, Menu, Modal, Field, feedback states
    components/               # AppLayout, Sidebar, TopBar, CommandPalette, NoteCard, HistoryDialog, dialogs, editor/
    pages/                    # AuthPage, Dashboard, NotesPage, NotePage, SettingsPage
```

## REST API

All endpoints are under `/api`; everything except register/login/logout/health requires authentication.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Liveness + database check |
| POST | `/auth/register`, `/auth/login`, `/auth/logout` | Session |
| GET | `/auth/me` | Current user, including `preferences`, `mfaEnabled` |
| GET | `/auth/features` | What the server offers (`emailDelivery`) |
| POST | `/auth/mfa/verify`, `/auth/mfa/resend` | Second sign-in step (`{ code }` or `{ recoveryCode }`), bound to the `ns_mfa` cookie set by `/auth/login` |
| POST | `/auth/password/forgot` | `{ email }`: emails a reset link if an account uses it; always `202` with the same body (`503` when the server has no email) |
| POST | `/auth/password/reset` | `{ token, password }`: sets the new password from a reset link, signs out every session, clears this browser's cookie |
| GET | `/account/security` | Two-step status, recovery codes left, whether email is available |
| POST | `/account/security/challenge` | Email a code for `{ action: mfa_enable \| mfa_disable \| recovery_codes, password }` |
| POST | `/account/mfa/enable`, `/account/mfa/disable`, `/account/mfa/recovery-codes` | With that code (disable also accepts password + recovery code) |
| GET / DELETE | `/account/sessions`, `/account/sessions/:id` | List / end sessions; `POST /account/sessions/revoke-others` |
| GET | `/account/security/events` | Recent security activity |
| PATCH | `/account/profile` | Change display name (`{ name }`) |
| PATCH | `/account/preferences` | Save `{ theme?, notesView? }` |
| POST | `/account/password` | Change password (`{ currentPassword, newPassword }`); signs out other sessions and sets a new cookie |
| GET | `/account/export/summary` | Counts and estimated size; 409/413/429 if an export can't start |
| GET | `/account/export` | Download the ZIP |
| DELETE | `/account` | Delete the account (`{ password, confirmation: "DELETE" }`) |
| GET | `/dashboard` | Stats, pinned and recent notes |
| GET | `/notes?view=all\|pinned\|archived\|trash&folderId=&tagId=&q=&sort=&limit=&offset=` | List/search (returns `{ notes, hasMore }`) |
| POST | `/notes` | Create |
| GET / PATCH | `/notes/:id` | Read / update (title, content, folderId, tagIds, isPinned, isArchived, baseRevision) |
| DELETE | `/notes/:id` | Move to Trash |
| POST | `/notes/:id/restore` | Restore from Trash |
| DELETE | `/notes/:id/permanent` | Delete forever (must be in Trash) |
| DELETE | `/notes/trash` | Empty Trash |
| POST | `/notes/:id/attachments` | Upload through the API (multipart field `file`; up to 4.5 MB on Vercel) |
| POST | `/notes/:id/attachments/uploads` | Start a direct upload (`{ name, type, size }`): returns a one-time upload URL and a token |
| POST | `/notes/:id/attachments/uploads/complete` | Verify and record a direct upload (`{ token }`) |
| GET | `/cron/maintenance` | Daily housekeeping; requires `Authorization: Bearer <CRON_SECRET>` |
| GET / DELETE | `/attachments/:id/file`, `/attachments/:id` | Download / delete |
| GET | `/notes/:id/versions` | Version list, newest first (`{ versions: [{ id, title, createdAt, excerpt, words }] }`) |
| GET | `/notes/:id/versions/:versionId` | One version with full content (`{ version }`) |
| POST | `/notes/:id/versions/:versionId/restore` | Restore; body `{ baseRevision }` (required). Returns `{ note }`, or 409 if the note changed |
| GET / POST / PATCH / DELETE | `/folders`, `/folders/:id` | Folders |
| GET / POST / PATCH / DELETE | `/tags`, `/tags/:id` | Tags |

## Known limitations

- Version history stores full copies (not diffs), so storage per note is up to `VERSION_RETENTION` × note size. Attachments are not versioned: restoring a version restores the text and image references, not deleted attachment files.
- With the default settings (`RATE_LIMIT_STORE=memory`, `STORAGE_DRIVER=local`) the standalone server is single-instance: limits are per process and files are on its disk. To run several instances, use `RATE_LIMIT_STORE=database` and Supabase Storage, as the Vercel setup does.
- The app and API must share one origin (the frontend calls `/api` relatively); hosting them on different domains is not supported.
- No real-time multi-tab sync: if the same note is edited in two tabs, the second tab's save is rejected with a conflict and asks you to reload, instead of merging the edits.
- Password recovery needs email: on a server without an email provider (`MAIL_DRIVER=none`) a forgotten password can't be recovered by the user, and an administrator would have to set a new hash in the database. With email, anyone who controls a user's inbox can reset the password (and pass two-step sign-in, which uses the same inbox).
- No email verification, by design: an account can be registered with an address its owner doesn't control. Mail for it (two-step codes, reset links) then goes to the real owner of that address, who could take the account over with a reset. Email addresses can't be changed.
- Registration says when an email address is already taken (`409`), so it reveals which addresses have accounts; it is rate-limited per IP. Hiding it would need a confirmation email before the account exists, which is the verification step NoteSpace leaves out. Login and password-reset requests reveal nothing (same answers, same timing).
- Password reset links: anyone who knows an address can use up its total allowance (10 links an hour) from many IPs; the owner can still get links from a browser that has signed in to the account before, but not from a new device until the hour passes.
- Login attempts are limited per IP and per account. The per-account limit means someone who knows an email can keep its owner from logging in for up to 15 minutes at a time; existing sessions keep working. There is no general API rate limit.
- Unsaved edits rescued after a session ends live in that browser tab only, and are offered only if the note hasn't changed since.
- Demo accounts, when enabled, show what one visitor writes to the others until the daily reset; there is no moderation.
- Deleting an attachment that is embedded in a note leaves a broken image in that note.
- The upload quota is checked before writing, so several simultaneous uploads can exceed it by up to 10 MB each.
- Search uses `ILIKE` with indexes on the per-user filters only; for very large accounts add a `pg_trgm` GIN index on `title`/`plainText`.
- Backups have no built-in retention or encryption; prune and encrypt them with your own tooling.
- Prisma's CLI config loader depends on `effect` and `deepmerge-ts`; `backend/package.json` pins patched versions through `overrides` (`effect` 3.22.6, `deepmerge-ts` 8.0.2), so `npm audit` reports 0 vulnerabilities. Remove the overrides when Prisma ships these versions itself.

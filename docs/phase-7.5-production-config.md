# Production configuration (Phase 7.5)

Every variable the application reads (from `backend/src/config.js`, the only place configuration is
read; the frontend reads **no** environment variables). All are **backend** variables, set in **Vercel →
Project → Settings → Environment Variables → Production**. Vercel applies changes only to new
deployments, so **every change needs a redeploy**. Placeholders only; never put real values in the
repository or in chat.

| Variable | Required | Purpose | Example placeholder | Secret |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | **yes** | production mode: Secure cookies, generic errors, stricter startup checks | `production` | no |
| `DATABASE_URL` | **yes** | Supabase **transaction pooler** (6543) for the app | `postgresql://postgres.<ref>:<password>@<region>.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=3&pool_timeout=20&sslmode=require` | **yes** |
| `JWT_SECRET` | **yes** | signs session tokens; ≥ 32 characters | `<64 random hex characters>` | **yes** |
| `CLIENT_ORIGIN` | **yes** | public https URL (CORS, CSRF, cookies, reset links) | `https://<project>.vercel.app` | no |
| `TRUST_PROXY` | **yes** on Vercel | proxies in front, for client IPs in rate limits | `1` | no |
| `STORAGE_DRIVER` | **yes** on Vercel | `supabase` (local disk refused on Vercel) | `supabase` | no |
| `SUPABASE_URL` | **yes** | project URL | `https://<ref>.supabase.co` | no |
| `SUPABASE_SECRET_KEY` (legacy `SUPABASE_SERVICE_ROLE_KEY`) | **yes** | server access to Storage | `sb_secret_<…>` | **yes** |
| `SUPABASE_PUBLISHABLE_KEY` (legacy `SUPABASE_ANON_KEY`) | **yes** | browsers send it with signed uploads | `sb_publishable_<…>` | public by design |
| `CRON_SECRET` | **yes** | authenticates the daily cron (Vercel sends `Bearer <secret>`); ≥ 16 characters; without it the cron endpoint always answers 401 | `<32+ random characters>` | **yes** |
| `SUPABASE_BUCKET` | optional | private bucket name | `attachments` | no |
| `RATE_LIMIT_STORE` | optional | `database` (default in production; required on Vercel) | `database` | no |
| `STORAGE_TOTAL_LIMIT_MB` | recommended | cap on all files (Supabase Free: 1 GB) | `900` | no |
| `UPLOAD_QUOTA_MB` | recommended | per-account file quota | `100` | no |
| `EXPORT_MAX_MB`, `EXPORT_RATE_LIMIT` | recommended | export size cap; exports per user per hour | `250`, `2` | no |
| `AUTH_RATE_LIMIT`, `LOGIN_ACCOUNT_LIMIT` | optional | per-IP and per-account auth attempts per 15 min | `20`, `10` | no |
| `VERSION_RETENTION`, `VERSION_INTERVAL_MINUTES` | optional | versions kept per note; snapshot interval | `50`, `10` | no |
| `DEMO_ACCOUNTS` | optional, **leave unset at launch** | shared demo accounts; only the exact value `true` turns them on in production | `true` | no |
| `MAIL_DRIVER` | optional | `mailjet` to send email; unset = email features off and shown as unavailable | `mailjet` | no |
| `MAILJET_API_KEY`, `MAILJET_API_SECRET` | with Mailjet | Mailjet credentials | `<from Mailjet>` | **yes** |
| `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | with Mailjet | validated sender | `you@example.com`, `NoteSpace` | no |
| `MAILJET_API_URL`, `MAIL_OUTBOX_DIR`, `PORT`, `UPLOAD_DIR`, `FRONTEND_DIST`, `SERVE_FRONTEND` | no | tests or self-hosting only; not used on Vercel | — | no |
| `VERCEL` | set by Vercel | marks the serverless runtime | — | — |

**Migrations** are not run by Vercel. Run them from your computer with the **session pooler** URL
(port 5432): `DATABASE_URL=<session pooler URL> npm run migrate:deploy --prefix backend`.

## Fails safely (verified 10 December 2026, from a folder with no `.env`)

| Missing or unsafe setting | Result |
| --- | --- |
| no `DATABASE_URL` | refuses to start: "missing required environment variable DATABASE_URL" |
| no `JWT_SECRET` | refuses to start, naming it |
| `JWT_SECRET` shorter than 32 characters | refuses to start |
| production without `CLIENT_ORIGIN` | refuses to start |
| production `CLIENT_ORIGIN` on plain http | refuses to start (Secure cookies need https) |
| Vercel with local disk storage | refuses to start |
| `CRON_SECRET` shorter than 16 characters | refuses to start; unset → cron answers 401 |
| `MAIL_DRIVER=console` or `outbox` in production | refuses to start (`mfa.test.mjs`) |
| `DEMO_ACCOUNTS` unset, or any value but `true`, in production | demo accounts off: not offered, and their public password doesn't sign in |

No message prints a secret value (`deploy.test.mjs` checks the startup guard matrix).

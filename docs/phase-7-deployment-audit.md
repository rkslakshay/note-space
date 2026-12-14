# Deployment audit: Vercel Hobby + Supabase Free (Phase 7)

`docs/deployment.md` (Phase 6) stays the step-by-step guide. This audit re-checks its assumptions and
adds the full environment-variable reference. **Nothing was run against real Vercel, Supabase or Mailjet
accounts.**

## Provider facts, re-checked 9 December 2026 (official pages)

| | Now stated | Change since 29 Nov 2026 |
| --- | --- | --- |
| Vercel Hobby, functions | 300 s maximum (also the default), 2 GB / 1 vCPU | — |
| Vercel Hobby, monthly | 1 M invocations, 4 active-CPU hours, 360 GB-hrs memory, 100 GB fast data transfer, 10 GB origin transfer, 1 M CDN requests | — |
| Vercel cron | once a day at most, ±59 min; described as a legacy feature moving to "Schedules" | — |
| Vercel over quota | no billing; the feature is blocked until 30 days have passed | the deployment guide said "paused (503 DEPLOYMENT_PAUSED)"; the plan page now says "blocked until 30 days have passed" |
| Vercel personal use | the Hobby **plan page** no longer states a personal/non-commercial limit | the guide cited the terms (§4); **re-read Vercel's terms before launch** |
| Supabase Free | 500 MB database, 1 GB storage, 50 MB per file, 5 GB egress, 2 active projects | — |
| Supabase pausing | after 1 week of inactivity | — |
| Supabase backups | automatic backups **not included**; PITR not included | — |
| Supabase pooler limits (Free) | not stated on the pricing page | keep `connection_limit=3` in `DATABASE_URL` |

## Compatibility with the code (checked in this phase)

- One function (`api/index.js`); the frontend is served by the CDN (`frontend/dist`). `deploy.test.mjs`
  and `serverless.test.mjs` exercise the serverless handler, cold starts, `waitUntil` email sending,
  storage isolation and the cron.
- The daily cron (`/api/cron/maintenance`, `CRON_SECRET`) now also resets demo accounts, but only when
  `DEMO_ACCOUNTS=true`. It's still one cron.
- **New migration** `20261208090000_daily_notes` must be applied (`npm run migrate:deploy`) **before**
  the new code serves traffic. It's additive, so the old code keeps working on the new schema.
- The frontend reads no environment variables at build time; nothing secret can end up in the bundle
  (`deploy.test.mjs` also scans `dist`).

## Environment variables (all backend; set in Vercel → Project → Settings → Environment Variables → Production)

Changing any of them takes effect on the **next deployment** (redeploy after editing). Never paste real
values into the repository; `vercel.env.example` has placeholders.

| Name | Purpose | Required | Example placeholder | Secret |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | production mode (Secure cookies, stricter checks) | yes | `production` | no |
| `DATABASE_URL` | Supabase transaction pooler URL | yes | `postgresql://postgres.<ref>:<password>@<region>.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=3&pool_timeout=20&sslmode=require` | **yes** |
| `JWT_SECRET` | signs session tokens | yes | 64+ random hex characters | **yes** |
| `CLIENT_ORIGIN` | the app's public URL (CORS, CSRF, cookies, reset links) | yes | `https://<project>.vercel.app` | no |
| `TRUST_PROXY` | number of proxies, for client IPs in rate limits | yes on Vercel | `1` | no |
| `STORAGE_DRIVER` | `supabase` on Vercel | yes | `supabase` | no |
| `SUPABASE_URL` | project URL | yes | `https://<ref>.supabase.co` | no |
| `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`) | server access to Storage | yes | `sb_secret_…` | **yes** |
| `SUPABASE_PUBLISHABLE_KEY` (or legacy `SUPABASE_ANON_KEY`) | sent by browsers with signed uploads | yes | `sb_publishable_…` | public by design |
| `SUPABASE_BUCKET` | private bucket name | no | `attachments` | no |
| `RATE_LIMIT_STORE` | `database` (required on Vercel; the default there) | no | `database` | no |
| `CRON_SECRET` | authenticates the daily cron | yes | 32+ random characters | **yes** |
| `STORAGE_TOTAL_LIMIT_MB` | cap on all files together | recommended | `900` | no |
| `UPLOAD_QUOTA_MB` | per-account file quota | recommended | `100` | no |
| `EXPORT_MAX_MB` / `EXPORT_RATE_LIMIT` | export size cap / exports per user per hour | recommended | `250` / `2` | no |
| `AUTH_RATE_LIMIT` / `LOGIN_ACCOUNT_LIMIT` | auth attempts per IP / per account per 15 min | no | `20` / `10` | no |
| `VERSION_RETENTION` / `VERSION_INTERVAL_MINUTES` | versions kept per note / snapshot interval | no | `50` / `10` | no |
| `DEMO_ACCOUNTS` | show and allow the shared demo accounts; reset daily by the cron | no (off by default in production) | `true` | no |
| `MAIL_DRIVER` | `mailjet` to send email; unset = no email features | no | `mailjet` | no |
| `MAILJET_API_KEY` / `MAILJET_API_SECRET` | Mailjet credentials | with Mailjet | from Mailjet | **yes** |
| `MAIL_FROM_EMAIL` / `MAIL_FROM_NAME` | validated sender | with Mailjet | `you@example.com` / `NoteSpace` | no |
| `MAILJET_API_URL` | override for tests only | no | — | no |
| `PORT`, `UPLOAD_DIR`, `FRONTEND_DIST`, `SERVE_FRONTEND`, `MAIL_OUTBOX_DIR` | self-hosting and tests only; ignored or refused on Vercel | no | — | no |
| `VERCEL` | set by Vercel itself | — | — | — |

Startup refuses to run, naming the variable (never printing its value), when a required one is
missing or unsafe (`production.test.mjs`, `deploy.test.mjs`).

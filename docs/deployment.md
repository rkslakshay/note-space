# Deploying NoteSpace for $0 (Vercel Hobby + Supabase Free + optional Mailjet Free)

Written November 2026 for Phase 6. **Nothing here has been run against real Vercel, Supabase or Mailjet
accounts**: every step below is for you to perform, and each external behaviour this project depends on
is listed under "What has been tested" with how it was (or wasn't) checked.

Costs: Vercel Hobby, Supabase Free and Mailjet Free have no charges and need no card (see section 0). Vercel Hobby is
for personal, non-commercial use; when a free quota runs out the providers pause or refuse service
rather than bill. Check each provider's current terms and quotas before you start.

## 0. Free tiers, as checked on 29 November 2026

From the providers' official pages on that date (Vercel: Hobby plan, limits, function usage, cron
usage, terms §4; Supabase: pricing, billing docs; Mailjet: pricing). Check them again before you start.

> **Re-checked 9 December 2026** (`docs/phase-7-deployment-audit.md`): limits unchanged. Two Vercel
> statements differ. The Hobby **plan page** no longer mentions personal/non-commercial use (re-read
> Vercel's terms), and it now describes going over quota as the feature being *blocked until 30 days
> have passed*, not as a paused deployment. Supabase Free still has **no automatic backups**.

| | Free | What happens at the limit | What would cost money (avoid) |
| --- | --- | --- | --- |
| **Vercel Hobby** | Free; personal, non-commercial use only (terms §4). Monthly: 1M function invocations, 4 active-CPU hours, 360 GB-hrs provisioned memory, 100 GB fast data transfer, 10 GB fast origin transfer, 1M CDN requests. Functions up to 300 s, 2 GB memory. Cron: once a day at most, timing ±59 min (Vercel now calls Cron Jobs a legacy feature, moving to "Schedules"; `vercel.json` crons still apply) | **Not billed: the deployment is paused** (visitors get `503 DEPLOYMENT_PAUSED`). Vercel's docs say a paused Hobby team does not resume on its own after the 30 days; you have to contact support or upgrade | Upgrading to Pro; adding a card. Vercel's general terms allow charging a card on record for anomalous use, so **don't add a payment method** to the Hobby account |
| **Supabase Free** | 2 active projects; 500 MB database; 1 GB file storage; 50 MB per file (NoteSpace caps 10 MB); 5 GB egress; no automatic backups | Not stated for Free in the pages checked. **Free projects are paused after 1 week of inactivity** (what counts as activity isn't documented); unpause in the dashboard | Upgrading to Pro or adding compute/add-ons |
| **Mailjet Free** | $0, 6,000 emails a month, 200 a day, no card at sign-up; APIs and SMTP included | Sending stops for the day/month | Paid plans (also the only way to remove Mailjet's logo, which the Free plan likely adds) |

Not confirmed (pages unavailable to automated reading): Mailjet's rules for single-address senders
and free webmail (Gmail/Yahoo) senders under DMARC. You'll see them when you add a sender; if Mailjet
insists on a domain you own, run NoteSpace without email (`MAIL_DRIVER` unset): everything except
two-step sign-in and password reset works.

NoteSpace's usage on these plans: one serverless function, one daily cron, attachments uploaded and
downloaded directly against Supabase Storage (the function never carries file bytes), exports
streamed and capped (`EXPORT_MAX_MB=250`). For a personal notebook this is far below every quota;
egress (5 GB/month on Supabase) is the first limit heavy attachment use would reach.

## 1. Environment variables

Set them in Vercel (*Project → Settings → Environment Variables*, **Production** environment). The
values are secrets unless marked public; none of them is ever sent to the browser except the
publishable key. `vercel.env.example` in the repository root lists them with placeholders.

| Variable | Needed | Value |
| --- | --- | --- |
| `NODE_ENV` | yes | `production` |
| `DATABASE_URL` | yes | Supabase **transaction pooler** URL (port 6543) with `?pgbouncer=true&connection_limit=3&pool_timeout=20&sslmode=require`. Use the `postgres.<project-ref>` user from Supabase's *Connect* dialog |
| `JWT_SECRET` | yes | New random value, at least 32 characters (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`). Never reuse the development one |
| `CLIENT_ORIGIN` | yes | The production URL, e.g. `https://notespace-yourname.vercel.app` (no path). Cookies, CORS, the CSRF check and password-reset links all use it |
| `TRUST_PROXY` | yes | `1` (Vercel sets the client IP in `X-Forwarded-For`) |
| `STORAGE_DRIVER` | yes | `supabase` (the app refuses to start on Vercel with local disk storage) |
| `SUPABASE_URL` | yes | `https://<project-ref>.supabase.co` |
| `SUPABASE_SECRET_KEY` | yes | A **secret** key (`sb_secret_…`) or the legacy `service_role` key. Server only |
| `SUPABASE_PUBLISHABLE_KEY` | yes | The publishable key (`sb_publishable_…`), public by design: browsers send it with signed uploads |
| `SUPABASE_BUCKET` | no | `attachments` (default) |
| `RATE_LIMIT_STORE` | no | `database` (default and required on Vercel) |
| `CRON_SECRET` | yes | At least 16 random characters; Vercel Cron sends it to the daily maintenance endpoint |
| `STORAGE_TOTAL_LIMIT_MB` | recommended | `900` (Supabase Free has 1 GB of file storage) |
| `UPLOAD_QUOTA_MB` | recommended | `100` per account |
| `EXPORT_MAX_MB`, `EXPORT_RATE_LIMIT` | recommended | `250` and `2`: an export must finish within Vercel's 300-second limit |
| `MAIL_DRIVER` | no | `mailjet` to send email; leave unset for none (two-step sign-in and password reset then show as unavailable) |
| `MAILJET_API_KEY`, `MAILJET_API_SECRET` | with Mailjet | From Mailjet's API keys page. Server only |
| `MAIL_FROM_EMAIL` | with Mailjet | The sender address you validated in Mailjet |
| `MAIL_FROM_NAME` | no | `NoteSpace` (default) |

Startup refuses, with a message naming the variable and without printing secret values, when any
of these is missing or unsafe: `DATABASE_URL`, `JWT_SECRET` (or shorter than 32), `CLIENT_ORIGIN`
(or not https), the Supabase URL/secret key, local storage or in-memory limits on Vercel, partial
Mailjet settings, a printing mail driver (`console`/`outbox`) in production, a short `CRON_SECRET`.
Without any mail settings it starts normally with email features off.

## 2. Supabase checklist (fresh project)

1. Create a free project in the region nearest your users. Save the database password somewhere safe.
2. **Turn off the Data API** (*Project Settings → Data API → Enable Data API* off). NoteSpace only talks to the database through Prisma, and Supabase's Prisma guide recommends turning the Data API off in that case. The migrations also lock it down (step 5), so this is a second, independent layer.
3. From *Connect*, copy the **transaction pooler** URL (port 6543, for `DATABASE_URL`) and the **session pooler** URL (port 5432, for migrations and backups only). Both use the `postgres.<project-ref>` user.
4. From *Project Settings → API keys*, copy a **secret key** and the **publishable key**.
5. Apply the migrations from your computer through the **session pooler** (Prisma migrations can't run through the transaction pooler). Use the same `postgres` user the app will use: the tables must be owned by, or readable with RLS bypass by, the app's user.
   ```bash
   cd backend
   DATABASE_URL="<session pooler URL>" npx prisma migrate status   # lists 8 pending on a fresh project
   DATABASE_URL="<session pooler URL>" npx prisma migrate deploy
   DATABASE_URL="<session pooler URL>" npx prisma migrate status   # "Database schema is up to date"
   ```
   Supabase's connection strings require TLS; if yours has no `sslmode`, add `?sslmode=require`.
   The eight migrations, in order: `init`, `revoked_tokens`, `note_versions`, `account_settings`, `shared_rate_limits`, `email_security`, `password_reset` (drops the unused `emailVerifiedAt` column), `close_data_api` (enables Row Level Security on every table and revokes the `anon`/`authenticated` roles' table privileges). All are additive except the documented column drop; none touches data on a fresh database.
6. In Supabase's *Advisors → Security Advisor*, check there is no "RLS disabled in public" warning. In the *SQL editor* you can confirm: `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r';` (all `true`).
7. Create the private bucket: `STORAGE_DRIVER=supabase SUPABASE_URL=… SUPABASE_SECRET_KEY=… node scripts/storage-setup.mjs` (private, 10 MB per file, PNG/JPEG/GIF/WebP/PDF only; safe to re-run). In *Storage*, check the bucket shows as private. Do not add Storage policies: the server uses the secret key and gives browsers only one-time signed upload URLs and short-lived signed download URLs, after checking ownership.
8. Never apply migrations to a database you care about without a backup first (`npm run backup`, see README).

**Applying later migrations** to an existing production database: back up, run `migrate status` to see what is pending, read each pending `migration.sql`, then `migrate deploy` through the session pooler. New tables must enable Row Level Security in their migration; `tests/deploy.test.mjs` fails if any table lacks it.

## 3. Vercel checklist

1. Push the repository to a Git host Vercel can import (a private GitHub repository is free), with the branch to deploy as its default branch or selected as Vercel's production branch. Import it as a new project. Root directory: the **repository root** (`vercel.json` sets install, build, output, the function, rewrites, headers and the cron). Framework preset: none.
2. Add the Production environment variables from section 1 (start with `CLIENT_ORIGIN` set to the URL Vercel shows for the project).
3. Deploy. Then confirm `CLIENT_ORIGIN` equals the production URL exactly and redeploy if you changed it. Preview deployments have other URLs, so their write requests are rejected by the CSRF check: use the production URL.
4. Check, in order:
   - `https://<app>/api/health` returns `{"ok":true}` (it returns 503 "Database not set up for NoteSpace" if the migrations are missing or the database user can't see the tables).
   - Register, create a note, upload an image and a PDF, open them, export your data, log out and in.
   - In the browser's developer tools: the `ns_token` cookie is `HttpOnly`, `Secure`, `SameSite=Lax`; page responses carry the CSP and HSTS headers from `vercel.json`.
   - *Settings → Cron Jobs* lists `/api/cron/maintenance` daily.
5. Function logs (*Logs*) show one JSON line per API request (method, path, status, time; no bodies or query strings).

## 4. Mailjet checklist (optional)

1. Create a free account at mailjet.com (6,000 emails a month, 200 a day).
2. *Account settings → Senders & domains*: add the sender address and click the confirmation link Mailjet sends it. With a domain of your own you could add SPF/DKIM there; NoteSpace doesn't need one, but deliverability is better with it.
3. *Account settings → API keys*: copy the API key and secret key into `MAILJET_API_KEY` / `MAILJET_API_SECRET`, set `MAIL_DRIVER=mailjet` and `MAIL_FROM_EMAIL`, redeploy.
4. Test: *Forgot password?* on your own account; check the email arrives and where (inbox or spam), and that the link opens the app's reset page on the production URL. Then turn on two-step sign-in in *Settings → Security* and sign in once with it.
5. If nothing arrives, the function log shows `Password reset email not sent: …` with Mailjet's error (never the link or code).

Senders on free webmail domains with strict DMARC (Mailjet names Yahoo and AOL) bounce or land in spam; Gmail addresses may also be filtered. Test before relying on email.

## 5. Local development

See README, "Local development". Without mail settings, development prints emails (codes and reset links) in the API terminal (`MAIL_DRIVER=console`); this driver is refused in production.

## 6. Production verification (after the first deployment)

Use two test accounts (A and B) and a phone-width window as well as a desktop one. Keep the
browser's developer tools open (Console and Network).

1. Landing page at `/` (signed out), `/privacy`, `/terms`.
2. Register A: lands on the dashboard straight away, no verification step, no email.
3. Log out, log in. Wrong password shows an error; the `ns_token` cookie is `HttpOnly; Secure; SameSite=Lax`.
4. Notes: create, edit (autosave indicator), reload and check the text survived; checklist note.
5. Folders, tags, search; pin, archive, trash, restore, empty trash.
6. Version history: edit a note several times, open History, restore an older version.
7. Attachments: upload an image and a PDF, open both, download the PDF; delete one.
8. Settings: rename, theme, password change (other sessions signed out), data export (ZIP opens).
9. With Mailjet: *Forgot password?* (link arrives, resets, signs out everywhere, old link fails); two-step sign-in on, log in with an emailed code, then with a recovery code; turn it off.
10. Sessions: sign in on a second browser, end it from Settings, confirm it's signed out.
11. Isolation: as B, open A's note URL and A's attachment URL (`/api/attachments/<id>/file`): both 404.
12. CSRF/CORS: from another site's console, `fetch('https://<app>/api/notes', {method:'POST', credentials:'include'})` is refused (403 or CORS error).
13. Rate limits: 21 wrong logins from one browser within 15 minutes → `429`.
14. `/api/health` → `{"ok":true}`; Vercel → *Logs*: no errors; *Cron Jobs*: maintenance listed.
15. Delete account B (and A when done): signed out, files gone from the bucket.

## 7. What has been tested, and how

| Area | Tested locally (real code, local PostgreSQL) | With stand-ins (mocks) | Against the real service | Not tested |
| --- | --- | --- | --- | --- |
| Express app through Vercel's calling convention (`api/index.js`) | yes, `vercelLike.mjs` | | | the real Vercel runtime, build and bundle size |
| Function ending after the response; `waitUntil` | | yes: process exits after the response, waiting only for `waitUntil` work; a control mode shows lost work is detected | | Vercel's actual freezing behaviour |
| Request context for `waitUntil` | | `Symbol.for('@vercel/request-context')`, matching `@vercel/functions` 3.11.3's implementation | | whether Vercel's runtime still provides it (if not, emails are sent before the reply instead: tested) |
| Cold starts, 60 concurrent requests, pooled connections (≤3 per instance, reused) | yes | | | Supabase's pooler under load |
| Rate limits shared across instances and restarts | yes (database store) | | | |
| Supabase Storage (signed uploads/downloads, private bucket, limits, isolation, deletion) | | yes, a stand-in written from Supabase's REST documentation | | real Supabase Storage |
| Row Level Security lockdown | yes: every table, a role with grants sees nothing, health check catches a wrong role | | | Supabase's `anon` role and Data API |
| Mailjet | | yes, a stand-in for the Send API v3.1 (auth, request shape, refusals, slow answers) | | real delivery and spam placement |
| Migrations | yes, applied in order to the local database | | | a fresh Supabase project |
| Vercel request/response limits (4.5 MB bodies, 300 s) | the app's own 3 MB JSON cap and streamed export | | | the platform limits themselves |
| Frontend | build, routes, responsive and dark-mode checks in a local browser | | | other browsers and real devices |

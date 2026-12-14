# Launch checklist (Phase 7)

**Readiness (Phase 7.5): READY FOR MANUAL RELEASE REVIEW.** The code is tested locally; the steps below need
your accounts and approval, and none of them has been run.

## A. Test results for this working tree (9 December 2026, Windows 11, Node 24.19.0, PostgreSQL 18.6 local)

| Suite | Passed | Failed | Skipped |
| --- | --- | --- | --- |
| Frontend (Vitest, 11 files) | 121 | 0 | 0 |
| Frontend production build | succeeded | — | — |
| `api.test.mjs` | 53 | 0 | — |
| `security.test.mjs` | 60 | 0 | — |
| `versions.test.mjs` | 59 | 0 | — |
| `demo.test.mjs` (new) | 38 | 0 | — |
| `daily.test.mjs` (new) | 27 | 0 | — |
| `demoReset.test.mjs` (new) | 17 | 0 | — |
| `production.test.mjs` | 21 | 0 | — |
| `account.test.mjs` | 164 | 0 | — |
| `mfa.test.mjs` | 115 | 0 | — |
| `passwordReset.test.mjs` | 93 | 0 | — |
| `deploy.test.mjs` (re-run against the final frontend build) | 60 | 0 | — |
| `serverless.test.mjs` | 101 | 0 | — |
| `cronDemo.test.mjs` (added in Phase 7.5) | 18 | 0 | — |
| **Total** | **947** | **0** | **0** |

Phase 7.5 re-ran everything on 10 December 2026 with the same results; see `docs/phase-7.5-release-audit.md`, `phase-7.5-git-review.md` and `phase-7.5-production-config.md`.

Also run:
- `npm audit --omit=dev`: frontend 0; backend 4 high at the time (Prisma CLI only); **0 after the Phase 7.6 overrides**.
- Secret scan of every changed file: only documented placeholders.
- Migration check: applied locally, with `prisma migrate diff` showing no drift.
- Backup → restore into a scratch database: all 14 tables matched.
- Browser checks: demo sign-in, daily notes, templates, and responsive widths from 375 to 1440 px.

**Not tested:** real Vercel, Supabase or Mailjet; browsers other than Chromium; real phones.

## B. Manual steps, in order (you perform them; each needs your approval)

1. **Review and commit** the working tree on `v3-release` with your own Git identity, then push.
   (Nothing has been committed.)
2. **Supabase:** create a Free project. In *Connect*, copy the **transaction pooler** URL (6543) for the
   app and the **session pooler** URL (5432) for migrations. **Turn off the Data API**
   (*Project Settings → Data API*).
3. **Migrations**, from your computer with the session pooler URL:
   `DATABASE_URL=<session url> npm run migrate:deploy --prefix backend`. This applies all 9, including
   `daily_notes`. Then check *Database → Tables*: RLS is enabled on every table.
4. **Storage:** `npm run storage:setup --prefix backend` with `SUPABASE_URL` and `SUPABASE_SECRET_KEY`.
   It creates the private `attachments` bucket. Confirm the bucket isn't public.
5. **Vercel:** *Add New → Project → Import* the public GitHub repository; framework *Other*. Build
   settings come from `vercel.json`. Do **not** add a payment method.
6. **Environment variables:** set every variable marked *required* in
   `docs/phase-7-deployment-audit.md` (Production environment). Leave `DEMO_ACCOUNTS` unset unless you
   decide to offer demos. Recommended: launch with them off.
7. **First deploy**, then set `CLIENT_ORIGIN` to the exact `https://…vercel.app` URL and **redeploy**.
8. **Health:** open `https://<app>/api/health`. It should say ok, with the database and RLS checks passing.
9. **Smoke test (two browsers):** register A and B. As A, create a note, folder and tag, attach an image
   and a PDF, open today's daily note, and use a template. As B, confirm none of A's data is visible,
   and that opening A's note URL gives "not found".
10. **Export and deletion:** as A, download the export ZIP and check notes, versions and files; then
    delete A and confirm the files leave the bucket (*Storage → attachments*).
11. **Cron:** *Vercel → Project → Cron Jobs* lists `/api/cron/maintenance` daily. Trigger it once from
    the dashboard and check the response says ok.
12. **Optional email:** set `MAIL_DRIVER=mailjet` and its keys, redeploy, and test *Forgot password* and
    two-step sign-in with a real inbox before advertising either.
13. **Optional demos:** to offer them publicly, set `DEMO_ACCOUNTS=true`, redeploy, run
    `npm run demo:seed --prefix backend` with the production `DATABASE_URL`, and accept the residual
    risks in `docs/phase-7-demo-audit.md`.
14. **Backups:** take the first backup (`docs/phase-7-data-recovery.md`) and schedule the weekly one.

## C. Operations ($0)

- **Health:** `/api/health` checks the database and RLS. Use a free uptime pinger if you like; it also
  stops Supabase's inactivity pause, but read Supabase's terms on keep-alive use first.
- **Logs:** Vercel function logs (Hobby keeps them briefly). The app logs failures without passwords,
  tokens, cookies, authorization headers or note content (`deploy.test.mjs`, `passwordReset.test.mjs`).
- **Quotas:** Vercel *Usage* and Supabase *Usage* pages. Watch database size (500 MB), storage
  (1 GB; the app caps at `STORAGE_TOTAL_LIMIT_MB`) and egress (5 GB).
- **Rate limits:** stored in the `RateLimit` table and purged daily; a growing table means sustained
  abuse.
- **Incidents:**
  - **Database unreachable:** the API returns 503. Check whether the Supabase project is paused and unpause it.
  - **Storage failing:** uploads fail cleanly; the orphan clean-up removes partial files.
  - **Suspected secret leak:** rotate `JWT_SECRET`, which signs everyone out, plus the Supabase keys and `CRON_SECRET`, then redeploy.
  - **Data loss:** restore from the latest backup (`docs/phase-7-data-recovery.md`).

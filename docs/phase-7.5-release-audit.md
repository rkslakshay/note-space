# Release candidate audit (Phase 7.5, 10 December 2026)

**Verdict: READY FOR MANUAL RELEASE REVIEW.** The working tree passes every suite and audit below. It
has not been committed, and the deployment steps need your accounts and approval. Nothing was
committed, pushed or deployed, and no production system was contacted.

## 1. Git

See `phase-7.5-git-review.md`.
- **State:** `v3-release` at `c09a42a`, identical to `origin/v3-release`.
- **Changes:** 39 modified files, no deletions or renames, and 51 untracked files outside the
  protected `experiments/`.
- **Earlier work:** every change is explained, and the earlier uncommitted work is intact.

## 2. Secrets and artifacts

All 229 commit candidates were scanned (tracked changes and untracked files, `experiments/` included):

| Looked for | Found |
| --- | --- |
| API keys, Supabase keys, JWTs, private keys, provider tokens, cookies or session tokens, `JWT_SECRET=`/`CRON_SECRET=`/Mailjet values | none |
| Database URLs with credentials | only README placeholders (`USER:PASSWORD`, `STRONG_PASSWORD`) |
| Personal information | none; the only match is the public GitHub repository name |
| `.env`, dumps, `.sql` (other than migrations), databases, keys, uploads, backups, browser profiles | none among the candidates; `.env`, `uploads/`, `backups/` and every `dist/` and `node_modules/` are git-ignored |
| Binary or large (> 500 KB) files | none |
| Test data | none in files. The **development database** holds throwaway `@t.dev` accounts from the suites. They are never committed; `npm run cleanup:test-data -- --domain t.dev` removes them (deletes data: your call) |

## 3. Migrations

- **Order:** 9 migrations, in this order: `init`, `revoked_tokens`, `note_versions`, `account_settings`,
  `shared_rate_limits`, `email_security`, `password_reset`, `close_data_api`, `daily_notes`.
- **Destructive SQL:**
  - `password_reset` (Phase 5, already committed) drops `User.emailVerifiedAt`. That was intended:
    email verification was removed.
  - `daily_notes` contains only `ADD COLUMN` and `CREATE UNIQUE INDEX`; its `DROP` appears only in the
    rollback comment.
- **Fresh scratch database, applied in two steps:**
  1. Applied the first 8 migrations, then inserted 2 users and 3 notes.
  2. Applied `daily_notes`.
  - **Notes kept:** all 3 notes were preserved with `dailyDate` NULL.
  - **Unique rule:** a second note for the same user and day is refused by PostgreSQL (23505, on insert
    and update); the same day for another user is allowed; any number of ordinary (NULL) notes is allowed.
  - **Index and RLS:** the index has Prisma's name, and RLS is still on every table.
  - **No drift:** `migrate status` up to date; `migrate diff` against `schema.prisma` reports no difference.
  - **Cleanup:** the scratch databases were dropped (0 left).
- **Development database:** up to date, with no drift.

## 4. Serverless and cron

- **Routing:** `vercel.json` sends `/api/*` to the single function `api/index.js` (the same Express
  app, no `listen`). Every other path rewrites to `index.html`, and assets are cached as immutable.
  `serverless.test.mjs` and `deploy.test.mjs` exercise the handler: cold start, 60 concurrent requests on
  one instance, a one-connection pool, a database outage, and `waitUntil` email.
- **Pooling:** transaction pooler with `pgbouncer=true&connection_limit=3` (documented; tested locally
  with a limit of 1).
- **Cron:** one job, `/api/cron/maintenance` at `17 4 * * *` (04:17 UTC daily). Hobby allows one run a
  day with ±59 minutes of precision (re-checked 9 December), so this fits.
- **Authorization:** without `CRON_SECRET` the endpoint always answers 401. A missing, wrong or
  non-Bearer secret gets 401, and there's no public reset route (`cronDemo.test.mjs`, 18 checks).
- **Demo reset in the cron:**
  - **Scope:** runs only when `DEMO_ACCOUNTS=true`; it resets 3 accounts, ends their sessions, and is
    idempotent. With demos off, nothing is reset.
  - **Other accounts:** an ordinary account is unchanged; nothing sensitive appears in the reply or
    server logs.
  - **Failures:** one account failing is logged and counted (`demoResetFailures`) without stopping the
    others or the rest of maintenance.

## 5. Production configuration

See `phase-7.5-production-config.md`: every variable, and what happens when critical ones are missing.
All guards were verified from a folder with no `.env`. Only the exact value `DEMO_ACCOUNTS=true` enables
demos in production.

## 6. Deployment and recovery

- `docs/deployment.md` and `phase-7-launch-checklist.md` cover:
  - the Supabase project and both pooler URLs;
  - turning off the Data API (RLS is the backstop, and `/api/health` fails if it's missing);
  - the private bucket (`npm run storage:setup`);
  - migrations through the session pooler;
  - Vercel import and variables.
- **Free-tier facts:** re-checked 9 December. `deployment.md` now carries a dated note on the two Vercel
  wording changes.
- **Backups:** **there are no automatic backups** on Supabase Free. The $0 plan in
  `phase-7-data-recovery.md`:
  - weekly `npm run backup` (database + every stored file) from your own computer;
  - keep 4 backups, one copy off the machine;
  - a monthly test restore into a scratch database.

  The backup and restore round trip was verified in Phase 7: all 14 tables matched, and all 118 files
  were restored.

## 7. Demo accounts

| Check | Result |
| --- | --- |
| Off by default in production | yes (`config.demoAccounts = false`) |
| Needs `DEMO_ACCOUNTS=true` exactly | yes (`TRUE`, `1` and others leave them off) |
| Public credentials can't change the password, profile, two-step sign-in, others' sessions or deletion, or request a reset | 403/400, tested (`demo.test.mjs`) |
| Off means unusable | public password refused (401) and not offered (`cronDemo.test.mjs`) |
| Reset never touches normal users | byte-for-byte check (`demoReset.test.mjs`, `cronDemo.test.mjs`) |
| Sample content | fictional names (Maya, Leo, Sam, Priya, Jon) and invented text; the reading list names published books and their authors. No real personal data |
| Visitors warned | login panel ("shared … reset every day"), in-app banner, Settings notice, privacy policy section |

**Recommendation: launch with demo accounts off.** Turn them on later, once the deployment has run
cleanly for a while and you've watched the free-tier usage. Content written by visitors is
unmoderated until the daily reset.

## 8. Regression (this working tree)

| Suite | Passed | Failed |
| --- | --- | --- |
| Frontend (Vitest) | 121 | 0 |
| api | 53 | 0 |
| security | 60 | 0 |
| versions | 59 | 0 |
| demo | 38 | 0 |
| daily | 27 | 0 |
| demo-reset | 17 | 0 |
| cron-demo (new in 7.5) | 18 | 0 |
| production | 21 | 0 |
| account | 164 | 0 |
| mfa | 115 | 0 |
| password reset | 93 | 0 |
| deploy | 60 | 0 |
| serverless | 101 | 0 |
| **Total** | **947** | **0** |

Phase 7 baseline: 929 → 947 now (+18, the new `cronDemo.test.mjs`); nothing failed or was skipped. Environment: Windows 11, Node 24.19.0, PostgreSQL 18.6 (local), Chromium for browser checks.

Also:
- **Build:** the production frontend build succeeded.
- **Audits:** `npm audit --omit=dev` reports frontend 0 and backend 4 high at the time (Phase 7.6 fixed them: now 0) (Prisma CLI config
  loader only; see below).
- **Secret scan:** clean.
- **Protected files:** the E2EE spec, decision record, design questions, audit report, review ZIP and
  all 146 `experiments/` files are byte-identical.

## Open items

- **Prisma CLI advisories:** resolved in Phase 7.6 with npm `overrides` (`effect` 3.22.6, `deepmerge-ts` 8.0.2); `npm audit` now reports 0 for both packages. See `docs/phase-7.6-commit-plan.md`.
- **Untested against real providers:** Vercel, Supabase, Mailjet; browsers other than Chromium; phones.

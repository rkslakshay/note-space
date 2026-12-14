# Phase 7.6: dependency fix and final commit plan (14 December 2026)

**Nothing has been committed, pushed or deployed.** This plan waits for your approval.

## 1. Prisma CLI advisories: fixed

| Advisory | Package (vulnerable range) | Path | Fixed by |
| --- | --- | --- | --- |
| GHSA-ggr8-5vv4-36mx (stack exhaustion on recursive objects), high | `deepmerge-ts` < 8.0.0 (had 7.1.5) | `prisma@6.19.3` → `@prisma/config@6.19.3` → `deepmerge-ts` (exact pin `7.1.5`) | **8.0.2** |
| GHSA-7589-6fvf-x4pw (ReDoS in `Schema.TemplateLiteral`), high | `effect` ≤ 3.22.0 (had 3.21.0) | `prisma@6.19.3` → `@prisma/config@6.19.3` → `effect` (exact pin `3.21.0`) | **3.22.6** |

`npm audit` counted 4 "high" findings: these two, plus `@prisma/config` and `prisma`, which only
inherit them. Neither package is a direct dependency, and `@prisma/config` pins both exactly, so the only
fix short of Prisma 7 (a major migration) is npm **`overrides`**.

**Compatibility checked before changing anything:**
- **`effect`:** `@prisma/config` uses only `Schema`, `Either`, `identity` and `effect/Function`.
  3.22.6 is a minor release of the same major, with the same dependencies as 3.21.0.
- **`deepmerge-ts`:** used in one place, a dynamic `import("deepmerge-ts")` passed to `c12` as the
  config merger. That only runs when a `prisma.config.*` file exists, and this project has none.
  8.0.2 keeps the `deepmerge` export and both module formats, and needs Node ≥ 16.9.

**Change:** `backend/package.json` gains `"overrides": { "effect": "3.22.6", "deepmerge-ts": "8.0.2" }`.
`backend/package-lock.json` changes only those two entries (version, URL, integrity, engines, funding)
and copies the existing `engines` field into the lockfile root. No other package changed.

**Verified after a clean `npm ci`** (Node 24.19.0, npm 11.17.0):

| Check | Result |
| --- | --- |
| `npm ls effect deepmerge-ts` | 3.22.6 and 8.0.2, both marked "overridden" |
| `npm audit` and `npm audit --omit=dev` (backend) | 0 vulnerabilities |
| `npm audit` (frontend) | 0 vulnerabilities |
| `prisma --version` | CLI, client and engines 6.19.3; query and schema engines present |
| `prisma validate`, `migrate status` | valid; up to date |
| Prisma client query against the dev database | ok |
| `prisma validate` **with a `prisma.config.mjs`** (exercises `c12` + `deepmerge-ts` 8) | config detected, schema valid |
| bcrypt native module | hashes and verifies |
| Fresh scratch database | 9 migrations applied; same-day rule refuses duplicates (23505); RLS on every table; no drift; dropped |
| Full suite | see §4 |

npm 11.17 now holds back dependencies' install scripts (`@prisma/client`, `@prisma/engines`, `bcrypt`,
`prisma`) until approved with `npm approve-scripts`. This was already the case before this change, it
wasn't approved here, and everything above works because the project's own `postinstall` (`prisma
generate`) still runs. Vercel's build also runs `prisma generate` explicitly.

**Rollback:** remove `overrides` from `backend/package.json` and restore the lockfile with
`git checkout -- backend/package-lock.json`.

## 2. Files to commit (four commits, in order)

Splitting into batches is optional. Two files mix batches (`Sidebar.jsx`, `AppLayout.jsx`), and
`backend/package.json` mixes Phase 7 scripts with the overrides. For those, each commit stages the
exact intended file content directly (`git hash-object -w` + `git update-index --cacheinfo`), so
working files are never touched. Before each commit, a temporary `git worktree` of the staged tree will
be built and tested; anything that fails stops the plan.

### Commit 1: earlier uncommitted work (fonts, CSP, image safety, frontend tests)

```
frontend/index.html                     frontend/src/main.jsx
frontend/src/index.css                  frontend/package.json
frontend/package-lock.json              frontend/public/licenses/inter-OFL.txt
frontend/public/licenses/newsreader-OFL.txt
vercel.json                             backend/src/app.js
frontend/vite.config.js                 frontend/build/storageCsp.js
frontend/build/storageCsp.test.js       frontend/build/cspHeaders.test.js
frontend/src/components/editor/extensions.js
frontend/src/components/editor/RichEditor.jsx
frontend/src/hooks/useAutoSave.js       frontend/src/context/AuthContext.jsx
frontend/scripts/serve-dist.mjs
frontend/src/test/fakeApi.js            frontend/src/test/fakeBackend.js
frontend/src/test/renderApp.jsx         frontend/src/test/setup.js
frontend/src/components/a11y.test.jsx  frontend/src/components/editor/imageSrc.test.js
frontend/src/components/editor/rendering.test.jsx
frontend/src/context/drafts.test.jsx    frontend/src/hooks/useAutoSave.test.jsx
frontend/src/pages/auth.test.jsx        frontend/src/pages/notes.test.jsx
frontend/src/utils/diff.test.js
frontend/src/components/Sidebar.jsx     (only the focus-handling hunks)
frontend/src/components/AppLayout.jsx   (only the id/aria-label hunk)
```

> Self-host fonts, tighten CSP, block remote note images, add frontend tests
>
> Bundle Inter and Newsreader with the app and drop Google Fonts. The CSP is now style-src 'self' and
> font-src 'self', and a build plugin pins img/connect to the configured Supabase project. Remote and
> malformed image sources in notes are shown as placeholders instead of being loaded. Rescued drafts are
> dropped when another account signs in. The sidebar toggle keeps keyboard focus. Adds a Vitest suite
> with an in-memory API.

### Commit 2: demo accounts, daily notes, templates, Markdown export, release docs (Phase 7 / 7.5)

```
README.md                               vercel.env.example
docs/deployment.md                      docs/notespace-4-audit.md
docs/phase-7-data-recovery.md           docs/phase-7-demo-audit.md
docs/phase-7-deployment-audit.md        docs/phase-7-known-limitations.md
docs/phase-7-launch-checklist.md        docs/phase-7-master-baseline.md
docs/phase-7-master-plan.md             docs/phase-7-performance-audit.md
docs/phase-7-security-audit.md          docs/phase-7.5-git-review.md
docs/phase-7.5-production-config.md     docs/phase-7.5-release-audit.md
docs/phase-7.6-commit-plan.md
backend/package.json                    (without the "overrides" block)
backend/prisma/schema.prisma
backend/prisma/migrations/20261208090000_daily_notes/migration.sql
backend/scripts/demo-seed.mjs           backend/src/config.js
backend/src/index.js                    backend/src/lib/demo.js
backend/src/middleware/auth.js          backend/src/routes/index.js
backend/src/controllers/attachmentsController.js
backend/src/controllers/authController.js
backend/src/controllers/exportController.js
backend/src/controllers/notesController.js
backend/src/controllers/versionsController.js
backend/src/services/demoReset.js       backend/src/services/maintenance.js
backend/src/services/noteService.js     backend/src/services/versionService.js
backend/tests/demo.test.mjs             backend/tests/demoReset.test.mjs
backend/tests/daily.test.mjs            backend/tests/cronDemo.test.mjs
frontend/src/App.jsx                    frontend/src/api/client.js
frontend/src/components/AppLayout.jsx   (rest: DemoBanner)
frontend/src/components/Sidebar.jsx     (rest: Daily notes link)
frontend/src/components/DemoAccounts.jsx  frontend/src/components/DemoBanner.jsx
frontend/src/components/TemplateDialog.jsx
frontend/src/pages/AuthPage.jsx         frontend/src/pages/DailyPage.jsx
frontend/src/pages/Dashboard.jsx        frontend/src/pages/Landing.jsx
frontend/src/pages/LegalPage.jsx        frontend/src/pages/NotePage.jsx
frontend/src/pages/SettingsPage.jsx
frontend/src/utils/dates.js             frontend/src/utils/markdown.js
frontend/src/utils/markdown.test.js     frontend/src/utils/templates.js
```

> Add hardened demo accounts, daily notes, templates and Markdown export
>
> Demo accounts (off in production unless DEMO_ACCOUNTS=true): public credentials can't change the
> password, profile, two-step sign-in or other visitors' sessions, or delete the account; size limits;
> stale saves refused; a transactional reset run by the daily cron that never touches other accounts.
> Daily notes: a nullable Note.dailyDate with a unique (userId, dailyDate) index (additive migration),
> a calendar page and "Today's note". Six templates, per-note Markdown export, and the dev server
> watches src only. Adds demo, demo-reset, daily and cron tests, plus the Phase 7 and 7.5 audit,
> recovery and launch documentation.

### Commit 3: Prisma CLI advisory fix

```
backend/package.json        (adds "overrides")
backend/package-lock.json
```

> Pin patched effect and deepmerge-ts for the Prisma CLI
>
> @prisma/config 6.19.3 pins effect 3.21.0 (GHSA-7589-6fvf-x4pw) and deepmerge-ts 7.1.5
> (GHSA-ggr8-5vv4-36mx). Override them to 3.22.6 and 8.0.2; no other package changes. npm audit
> reports 0 vulnerabilities, and the Prisma CLI, client, migrations and config loading are unchanged.

### Commit 4 (your decision): E2EE design and isolated prototype

```
docs/e2ee-architecture.md  docs/e2ee-architecture-decision.md  docs/e2ee-design-questions.md
experiments/  (144 files: the prototype, its review package and the external-review bundle)
```

> Add E2EE design (spec 1.4) and an isolated prototype for independent review
>
> Not used by the application. The prototype lives in experiments/e2ee-prototype with its own
> dependencies; nothing in frontend/ or backend/ imports it.

It's a separate project that is protected and unchanged. Commit it here only if you want the design
public in this repository. The review ZIP sits in an ignored `dist/` folder and is never committed.
Skipping this commit changes nothing for the app.

## 3. Files to exclude

| Path | Reason |
| --- | --- |
| `.claude/launch.json` (modification) | Desktop-app tooling: adds a local `backend` dev-server entry. It's tracked since the baseline commit `f891884` with only the frontend entry; leave the change unstaged so the committed version stays as it is |
| `.graphifyignore`, `graphify-out/` | Local Graphify files; excluded through `.git/info/exclude`, never committed |
| `backend/.env`, `backend/uploads/*`, `backend/backups/`, every `node_modules/`, `frontend/dist/`, `experiments/e2ee-prototype/{.venv,dist}/` | Secrets, user data, dependencies and build output; already git-ignored and not in the candidate list |

## 4. Final checks (this working tree, with the overrides installed)

| Suite | Passed | Failed |
| --- | --- | --- |
| Frontend (Vitest) | 121 | 0 |
| api | 53 | 0 |
| security | 60 | 0 |
| versions | 59 | 0 |
| demo | 38 | 0 |
| daily | 27 | 0 |
| demo-reset | 17 | 0 |
| cron-demo | 18 | 0 |
| production | 21 | 0 |
| account | 164 | 0 |
| mfa | 115 | 0 |
| password reset | 93 | 0 |
| deploy | 60 | 0 |
| serverless | 101 | 0 |
| **Total** | **947** | **0** |

Also verified:
- **Build:** the production frontend build succeeded.
- **Secrets and artifacts:** the scan of all 235 candidates found only README placeholders and the
  public repository URL. There are no binaries or large files, and none of `.env`, databases, dumps,
  uploads, backups, `dist/` or `node_modules/`.
- **Startup guards:** checked from a folder with no `.env`. Startup refuses to run without
  `DATABASE_URL` or `JWT_SECRET`, with a short `JWT_SECRET`, without a production `CLIENT_ORIGIN` or
  with an http one, on Vercel with local disk, with a short `CRON_SECRET`, or with `MAIL_DRIVER=console`.
- **Demo accounts:** off by default in production (`DEMO_ACCOUNTS=TRUE` doesn't turn them on either).
- **Cron:** `cronDemo.test.mjs` checks that the cron never changes an ordinary account and refuses a
  wrong or missing secret.
- **Remote:** `origin/v3-release` = `c09a42a` = local HEAD, with no local commits.
- **Protected files:** the E2EE files and all `experiments/` files are byte-identical.
- **Other processes:** none were stopped. The other project on port 4100 was left alone, and the
  test servers used free ports.
- **Test data:** `cleanup:test-data` was not run; local test accounts are untouched.

## 5. Remaining risks and manual actions

1. **Approve this plan, or change it.** In particular decide on commit 4, and whether to keep four
   commits or squash 1–3 into one.
2. After the commits: **push** `v3-release` (fast-forward; no force) when you approve it.
3. **Deploy** following `docs/phase-7-launch-checklist.md` §B (Supabase, migrations through the
   session pooler, private bucket, Vercel variables, health check, smoke tests, cron, first backup).
4. Re-read Vercel's terms (the Hobby plan page no longer mentions personal use).
5. Keep demo accounts and email off at launch; enable them later on purpose.
6. **Remove the overrides** once Prisma depends on patched versions itself; re-run `npm audit` after any
   Prisma upgrade.
7. Not tested against real Vercel, Supabase or Mailjet, browsers other than Chromium, or phones.
8. Local `@t.dev` test accounts remain in the development database; remove them with
   `cleanup:test-data` only if you decide to.

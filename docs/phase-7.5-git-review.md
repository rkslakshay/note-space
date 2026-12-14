# Git review (Phase 7.5, 10 December 2026)

**Nothing has been committed or pushed.** This lists every change in the working tree, why it exists
and where it came from, so it can be reviewed before a commit.

## State

| | |
| --- | --- |
| Branch | `v3-release` |
| HEAD | `c09a42a` (Phase 6), identical to `origin/v3-release`; 0 local commits ahead |
| Remote | `origin` → `https://github.com/rkslakshay/note-space.git` (public) |
| Tracked files modified | 39 (no deletions, no renames, no stashes) |
| Untracked files outside `experiments/` | 47 (plus `backend/tests/cronDemo.test.mjs` and the three `phase-7.5` docs from this phase) |
| Untracked under `experiments/` | 144 (E2EE prototype and review bundle; protected, unchanged in Phases 7 and 7.5) |
| Ignored (correctly) | `backend/.env`, `backend/backups/`, `backend/uploads/*` (90 entries), every `node_modules/`, `frontend/dist/`, `experiments/e2ee-prototype/{.venv,dist}/` |

No existing work was overwritten. The 14 files modified before this conversation's application work
(fonts, CSP, editor safety, autosave and the frontend tests) are still present. Later edits to the same
files (`AppLayout.jsx`, `Sidebar.jsx`) were additions on top of them.

## Origin of the changes

The working tree mixes three batches. They can be committed together, or as three commits in this order.

### 1. Earlier uncommitted work (present when Phase 7 started)

| File | Change |
| --- | --- |
| `frontend/index.html`, `frontend/src/main.jsx`, `frontend/src/index.css`, `frontend/package.json`, `frontend/package-lock.json`, `frontend/public/licenses/*` | Fonts self-hosted (`@fontsource`), Google Fonts links removed, font licences added; Vitest, Testing Library and jsdom added as dev dependencies; remote-image placeholder styles |
| `vercel.json`, `backend/src/app.js`, `frontend/vite.config.js`, `frontend/build/storageCsp.js` (+ tests) | Stricter CSP (`style-src 'self'`, `font-src 'self'`, exact storage origin, no remote images); a build plugin adds a CSP meta tag limited to the configured Supabase project. `frontend/build/` is **source**, not build output |
| `frontend/src/components/editor/extensions.js`, `RichEditor.jsx` | Image sources classified; remote, invalid and unsafe images are never loaded automatically; editor accessibility label |
| `frontend/src/hooks/useAutoSave.js`, `frontend/src/context/AuthContext.jsx` | Rescued drafts are dropped when a different account signs in on the tab |
| `frontend/src/components/Sidebar.jsx` (part) | Earlier sidebar changes (the Daily notes link was added in Phase 7) |
| `frontend/scripts/serve-dist.mjs` | Serves the production build locally with the `vercel.json` headers |
| `frontend/src/test/*`, `*.test.js(x)` (8 files) | Frontend test suite with an in-memory fake API |
| `docs/e2ee-*.md`, `docs/notespace-4-audit.md`, `experiments/` | E2EE design and prototype (separate project; protected) |

### 2. Demo accounts (before Phase 7)

`backend/src/lib/demo.js`, `backend/scripts/demo-seed.mjs`, `backend/src/config.js` (`DEMO_ACCOUNTS`),
`backend/src/middleware/auth.js` (`req.isDemo`), `backend/src/controllers/authController.js` (features
list, login, reset refusal), `backend/src/routes/index.js` (guards), `attachmentsController.js` (demo
quota), `frontend/src/components/DemoAccounts.jsx`, `DemoBanner.jsx`, `pages/AuthPage.jsx`,
`pages/Landing.jsx`, `components/AppLayout.jsx`, and `.claude/launch.json` (a local dev-server entry for
the API).

### 3. Phase 7 (and 7.5)

| File | Change |
| --- | --- |
| `backend/src/lib/demo.js`, `routes/index.js`, `authController.js`, `middleware/auth.js` | Demo limits, required `baseRevision`, 4-hour sessions, reserved demo addresses |
| `backend/src/services/demoReset.js`, `scripts/demo-seed.mjs`, `services/maintenance.js`, `src/index.js` | Transactional reset; daily reset from the existing cron or the long-running server |
| `backend/src/services/versionService.js`, `notesController.js`, `versionsController.js` | Version retention per account (lower for demos) |
| `backend/prisma/schema.prisma`, `migrations/20261208090000_daily_notes/` | `Note.dailyDate` + unique (userId, dailyDate) |
| `notesController.js`, `routes/index.js`, `noteService.js`, `exportController.js` | Daily-note endpoints; `dailyDate` in lists and exports |
| `frontend/src/pages/DailyPage.jsx`, `utils/dates.js`, `App.jsx`, `api/client.js`, `Sidebar.jsx`, `Dashboard.jsx` | Daily notes page, link and "Today's note" |
| `frontend/src/utils/templates.js`, `components/TemplateDialog.jsx`, `Dashboard.jsx` | Templates |
| `frontend/src/utils/markdown.js` (+ test), `pages/NotePage.jsx` | Markdown export |
| `frontend/src/pages/SettingsPage.jsx`, `pages/LegalPage.jsx` | Demo notice; privacy text (demo section, self-hosted fonts) |
| `backend/package.json` | `--watch-path=src` for `npm run dev`; scripts `demo:seed`, `test:demo`, `test:demo-reset`, `test:daily`, `test:cron-demo` |
| `backend/tests/demo.test.mjs`, `demoReset.test.mjs`, `daily.test.mjs`, `cronDemo.test.mjs` | New tests |
| `README.md`, `vercel.env.example`, `docs/phase-7-*.md`, `docs/phase-7.5-*.md` | Documentation |

## Recommendations before committing

- **`.claude/launch.json`:** local tooling config for this desktop app (dev-server entries, no secrets).
  Commit it only if you want it shared; otherwise leave it out.
- **`experiments/`:** the E2EE prototype and the external-review bundle. It's a separate project;
  decide whether it belongs in this repository. Its review ZIP sits in an ignored `dist/` and won't be
  committed.
- Git warns that line endings will be converted to CRLF in the working copy (Windows `core.autocrlf`).
  That's harmless; the repository stores LF.
- Commit with your own identity only, with no AI co-author lines.

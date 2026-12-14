# Phase 7 baseline (8 December 2026)

Recorded before any Phase 7 change. The repository state is the source of truth; earlier reports were
treated as claims to re-check.

## Git

| | |
| --- | --- |
| Branch | `v3-release` |
| HEAD | `c09a42a` (Phase 6), equal to `origin/v3-release` |
| Remote | `origin` → `https://github.com/rkslakshay/note-space.git` |
| Stashes | none |
| Uncommitted at start | 45 status entries. Earlier, uncommitted work included: self-hosted fonts and a stricter CSP, image-source safety in the editor, autosave/drafts, a frontend test suite (Vitest), and the demo accounts added just before this phase. All of it was kept; nothing was reset or discarded |

## Architecture (as found)

- **Frontend:** React 19 + Vite 8, React Router, Axios, Tiptap 3 (task lists included), Tailwind 4. Routes are lazy-loaded except the shell, dashboard and notes list.
- **Backend:** Express 5, Prisma 6.19 on PostgreSQL. Auth uses bcrypt (cost 12), HS256 JWT in an httpOnly cookie, a revocation list, a session list, token versions, optional email two-step sign-in and recovery codes, and password reset by email. Rate limits are per IP and per account, in memory or in the database.
- **Deployment target:** Vercel Hobby (one function, `api/index.js`, and a daily cron), plus Supabase Free (Postgres through the pooler, a private Storage bucket, Data API closed by RLS). Mailjet is optional.
- **Migrations:** 8 at start, all applied locally (`prisma migrate status`: up to date).

## Protected files (must stay byte-identical in Phase 7)

| File | SHA-256 (first 16) |
| --- | --- |
| `docs/e2ee-architecture.md` (spec 1.4) | `e3142047bff24b95` |
| `docs/e2ee-architecture-decision.md` | `49aa3d8ab1de1d38` |
| `docs/e2ee-design-questions.md` | `34f809350ea4580a` |
| `docs/notespace-4-audit.md` | `3716d117475257c7` |
| `experiments/e2ee-prototype/dist/notespace-e2ee-review-spec1.4.zip` | `1798e4009d465981` |
| all 146 files under `experiments/` (excluding `node_modules`, `.venv`), as one list | `229e4aefe40ac556` |

## Baseline checks

| Check | Result |
| --- | --- |
| `frontend` production build | succeeded. Largest chunks: editor 464 kB (146 kB gzip), core 316 kB (103 kB gzip) |
| `frontend` tests (Vitest) | 116/116 passed |
| `npm run test:mfa` | 115 passed, 0 failed |
| `npm run test:reset` | 93 passed, 0 failed |
| `npm run test:deploy` | 60 passed, 0 failed |
| `npm run test:serverless` | 101 passed, 0 failed |
| `npm run test:account` | first run: a test server didn't start in time while four suites ran back to back. Re-run alone: 164 passed, 0 failed |
| `npm audit --omit=dev` (frontend) | 0 vulnerabilities |
| `npm audit --omit=dev` (backend) | 4 high, all inside the Prisma CLI's config loader (`deepmerge-ts` 7.1.5, `effect` 3.21.0), see `phase-7-security-audit.md` |

## Blockers found at baseline

None that prevent local work. Two issues were found and handled in this phase:
- The dev server (`node --watch`) restarted when Node lazily loaded files from `node_modules`, which dropped in-flight requests with 502s. Fixed (`--watch-path=src`).
- Backend dependency advisories in the Prisma CLI. Accepted with rationale; see the security audit.

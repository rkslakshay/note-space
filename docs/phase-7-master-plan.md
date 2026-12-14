# Phase 7 plan and decisions

Stages A–I as requested, done in this order, with the least risky reversible option chosen where
several existed. Alternatives are noted.

| Stage | Work | Outcome |
| --- | --- | --- |
| A | Baseline | `phase-7-master-baseline.md` |
| B | Demo account audit and hardening | `phase-7-demo-audit.md` |
| C | Security audit; fix confirmed issues | `phase-7-security-audit.md` |
| D | Data integrity, backups, restore test | `phase-7-data-recovery.md` |
| E | Product features | Daily notes, templates, dashboard quick actions, Markdown export; drawing and offline mode documented, not built |
| F | Performance and responsive checks | `phase-7-performance-audit.md` |
| G | Deployment and operations documentation | `phase-7-deployment-audit.md`, `phase-7-launch-checklist.md` |
| H | Full regression run | results in `phase-7-launch-checklist.md` |
| I | Readiness assessment | `phase-7-known-limitations.md` and the final report |

## Decisions

1. **Demo accounts are identified by email, not by a database flag.** There is no schema change, and the
   server decides from the account's stored email, never from the request. *Alternative:* an `isDemo`
   column. It is more flexible, but needs a migration and a way to set it safely.
2. **Daily notes are a nullable `dailyDate` column with a unique (userId, dailyDate) index**, instead of
   a separate table. Daily notes stay ordinary notes (search, folders, tags, history, export). The
   migration is additive and reversible (rollback SQL in the migration file). The browser sends its local
   date, so "today" follows the user's time zone.
3. **Templates are client-side** and only create new notes. There is no server or schema change.
4. **The automatic demo reset runs inside the existing daily maintenance cron**, which is already
   protected by `CRON_SECRET`. There is no new endpoint and no new scheduled job, so the cost is $0.
5. **Shared-account editing:** on demo accounts the server requires `baseRevision` on text edits, so a
   stale save is refused (409) instead of overwriting another visitor. Normal accounts are unchanged.
6. **Markdown:** export only (per note, converted in the browser from the editor's HTML, with no script
   execution). Import is deferred: it needs a Markdown parser dependency and sanitisation.
7. **Drawing/handwriting:** deferred. A canvas would add a node type, storage format and mobile input
   handling to the editor; a safe prototype isn't small. See `phase-7-known-limitations.md`.
8. **Offline mode:** design only (`phase-7-known-limitations.md` §Offline design).
9. **The Prisma CLI advisory** stays open: npm's fix is Prisma 7, a major migration, and pinning patched
   transitive versions failed because the npm registry was unreachable. Rationale and remedy are in the
   security audit.

## Explicitly not done (approval boundaries)

Nothing was committed, pushed or deployed. No external account was created or connected, and no
production database was touched. Demo accounts were not enabled anywhere but locally. The E2EE spec,
prototype and review archive were not modified.

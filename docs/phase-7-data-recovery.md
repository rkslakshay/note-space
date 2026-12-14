# Data integrity and recovery (Phase 7)

## Integrity: what protects notes, and the evidence

| Area | Mechanism | Evidence |
| --- | --- | --- |
| Autosave | saves carry `baseRevision`; a stale save gets 409 and the editor shows "changed elsewhere" instead of overwriting; unsaved text is kept as a local draft | `useAutoSave.test.jsx`, `drafts.test.jsx`, `security.test.mjs` (concurrency) |
| Version history | a snapshot of the replaced state inside the same locked transaction as the save; retention per note; restore needs `baseRevision` | `versions.test.mjs` (59) |
| Trash / restore / archive | soft delete; writes scoped to "owned and not in Trash"; permanent delete only from Trash | `api.test.mjs`, `versions.test.mjs` |
| Folders / tags | folder delete sets notes' folder to null; tag delete removes links only | `api.test.mjs` |
| Daily notes | unique (user, date) index, so concurrent first opens give one note; a trashed day's note is returned, not duplicated | `daily.test.mjs` (27) |
| Attachments | rows removed first, then stored files; files that fail to delete are removed by the daily orphan clean-up (after 24 h, so uploads in progress are safe) | `account.test.mjs`, `serverless.test.mjs` |
| Account deletion | cascade removes every row; stored files removed after; other accounts untouched | `account.test.mjs`, `deploy.test.mjs` (storage isolation) |
| Export | ZIP with account, folders, tags, notes (now with `dailyDate`), versions and attachment files, scoped to the user | `account.test.mjs` |
| Migrations | 9 migrations, all additive. Phase 7 added `20261208090000_daily_notes` (a column and a unique index; rollback SQL in the file). `prisma migrate diff` against the local database: no drift | run in this phase |

## Backups: what exists, and what doesn't

**Supabase Free has no automatic backups and no point-in-time recovery.** Confirmed on Supabase's
pricing and backups pages on 9 December 2026; they recommend regular `supabase db dump` with off-site
copies. Free projects also pause after a week of inactivity. Vercel keeps no data.

| Kind | How | Who runs it |
| --- | --- | --- |
| Database backup | `npm run backup` (`pg_dump` custom format) against the **session pooler or direct** URL (port 5432) | you, on a schedule (see below) |
| Attachment backup | the same command copies every object from the bucket (`STORAGE_DRIVER=supabase`) or the upload folder | you |
| User export | Settings → Your data → ZIP | each user |
| Disaster recovery | new Supabase project → migrations (`npm run migrate:deploy`) → `npm run restore <dir> --confirm` → point Vercel at it | you |
| Migration rollback | each migration file states its reverse SQL; restore from the pre-migration backup if data changed | you |

### Restore test (performed in this phase)

The development database (411 users, 657 notes, 367 versions, 147 attachment rows, 118 files) was
backed up with `npm run backup` (PostgreSQL 18 client tools), then restored with
`scripts/restore.mjs --confirm` into a **new scratch database**. Row counts matched in all 14 tables, and
all 118 files were restored. The scratch database was dropped and the backup copy deleted afterwards.
The source database was only read.

Observation: 29 attachment rows have no file in the local upload folder. All 29 belong to `@t.dev`
test accounts (checked with a read-only query); their files were written to a test storage stand-in. Run `npm run cleanup:test-data` for
`t.dev` accounts to clear them (needs your OK, since it deletes data).

### A $0 backup routine

1. Weekly (and before every migration), on your own computer:
   `DATABASE_URL=<session pooler URL> STORAGE_DRIVER=supabase SUPABASE_URL=… SUPABASE_SECRET_KEY=… npm run backup -- <folder>`.
2. Keep at least the last 4 backups, one copy off the computer (for example an encrypted archive on a
   personal drive). Backups contain every user's notes: treat them as sensitive.
3. Monthly: restore the newest backup into a scratch database (local PostgreSQL is enough) and compare
   counts, as above.
4. A scheduled cloud job (for example a GitHub Actions cron running `pg_dump`) is possible at $0 but would
   need database credentials as repository secrets on a public repository. It is not recommended without
   a careful review.

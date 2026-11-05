# NoteSpace

A full-stack notes app: rich-text notes with auto-save, folders, tags, search, pinning, archive, trash, image/PDF attachments, and light/dark themes.

**Stack:** React 19 + Vite + Tailwind CSS 4 + React Router + Axios + Tiptap · Node.js + Express 5 · PostgreSQL + Prisma 6 · bcrypt + JWT (httpOnly cookie)

## Local development

Requirements: Node.js 20+ and a running PostgreSQL server.

```bash
# 1. Backend
cd backend
npm install
cp .env.example .env        # then edit DATABASE_URL and JWT_SECRET
npx prisma migrate dev      # creates the database + tables
npm run dev                 # API on http://localhost:4000

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev                 # app on http://localhost:5173
```

Open http://localhost:5173 and create an account. The Vite dev server proxies `/api` to the backend, so the auth cookie stays same-origin.

## Environment variables (`backend/.env`)

The frontend has no environment variables: it always calls the API at the relative path `/api`, so the app and the API must be served from the same origin (in production the backend serves the built frontend itself, see below).

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | yes | `postgresql://USER:PASSWORD@HOST:5432/notespace?schema=public` (add `&sslmode=require` for managed databases) |
| `JWT_SECRET` | yes | Random string, at least 32 characters. Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Changing it signs everyone out |
| `NODE_ENV` | prod | `production` marks the session cookie `Secure`, enables HSTS and enforces the checks below |
| `CLIENT_ORIGIN` | prod | Public URL of the app, e.g. `https://notes.example.com` (no path). Used for CORS and the CSRF `Origin` check. In production it is required and must be `https` (plain `http` is only accepted for `localhost`) |
| `PORT` | no | HTTP port (default `4000`) |
| `TRUST_PROXY` | no | Number of reverse proxies in front of the app (default `0`). Set `1` behind nginx/Caddy/a load balancer so rate limiting sees real client IPs. Leave `0` if clients connect directly, or clients could fake their IP |
| `AUTH_RATE_LIMIT` | no | Login/register attempts per IP per 15 minutes (default `20`) |
| `UPLOAD_QUOTA_MB` | no | Attachment storage per user (default `500`) |
| `VERSION_RETENTION` | no | Versions kept per note; older ones are deleted when a new one is saved (default `50`) |
| `VERSION_INTERVAL_MINUTES` | no | During continuous editing, at most one automatic version per this many minutes (default `10`; `0` = every content change) |
| `UPLOAD_DIR` | no | Where attachments are stored (default `backend/uploads`); relative paths are resolved from `backend/` |
| `FRONTEND_DIST` | no | Built frontend to serve (default `../frontend/dist`) |
| `SERVE_FRONTEND` | no | `false` to serve the API only (when another server hosts `frontend/dist` on the same origin) |
| `BACKUP_DIR` | no | Default folder for `npm run backup` (default `backend/backups`) |
| `PG_BIN` | no | Folder containing `pg_dump`/`pg_restore` if they are not on `PATH` |

The server validates its configuration at startup and exits with a clear message if something is wrong (missing or short `JWT_SECRET`, invalid `CLIENT_ORIGIN`, non-numeric limits, …). `.env` files are git-ignored; never commit them.

## Production deployment

The backend serves both the API (`/api/*`) and the built frontend from one Node process. Put it behind a TLS-terminating reverse proxy (nginx, Caddy, a PaaS load balancer).

### 1. Build and install

```bash
git clone <repo> notespace && cd notespace

# Frontend: build static files (dev tooling is only needed for this step)
cd frontend
npm ci
npm run build                   # → frontend/dist

# Backend: runtime dependencies only (Prisma CLI is a runtime dependency, needed for migrations)
cd ../backend
npm ci --omit=dev               # also runs "prisma generate"
```

### 2. Configure

Create `backend/.env` (permissions `600`, owned by the service user):

```bash
NODE_ENV=production
DATABASE_URL="postgresql://notespace:STRONG_PASSWORD@db-host:5432/notespace?schema=public"
JWT_SECRET="<output of the generate command above>"
CLIENT_ORIGIN="https://notes.example.com"
TRUST_PROXY=1
PORT=4000
UPLOAD_DIR=/var/lib/notespace/uploads
```

Use a dedicated database user that owns the `notespace` database; it does not need superuser rights.

### 3. Migrate and start

```bash
cd backend
npx prisma migrate deploy       # applies pending migrations; never drops data or creates new migrations
npm start                       # node src/index.js
curl -s http://localhost:4000/api/health   # {"ok":true} when the app and database are up
```

Run `npx prisma migrate deploy` on every release before starting the new version. Do **not** run `prisma migrate dev` or `prisma migrate reset` against production.

### 4. Keep it running

Example systemd unit (`/etc/systemd/system/notespace.service`):

```ini
[Unit]
Description=NoteSpace
After=network.target

[Service]
User=notespace
WorkingDirectory=/opt/notespace/backend
ExecStart=/usr/bin/node src/index.js
Restart=on-failure
# backend/.env is loaded automatically; EnvironmentFile works too.

[Install]
WantedBy=multi-user.target
```

The server shuts down gracefully on `SIGTERM` (finishes in-flight requests).

### 5. Reverse proxy (TLS)

Minimal nginx server block:

```nginx
server {
  listen 443 ssl;
  server_name notes.example.com;
  # ssl_certificate / ssl_certificate_key ...
  client_max_body_size 12m;          # uploads are limited to 10 MB by the app

  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

With exactly one proxy in front, set `TRUST_PROXY=1`. Caddy (`reverse_proxy 127.0.0.1:4000`) works the same way.

### What the production server does

- `/assets/*` (hashed build files) are cached for a year; `index.html` is always revalidated, so new releases are picked up immediately.
- Unknown non-API paths return `index.html` (client-side routing); unknown `/api` paths return JSON errors.
- Pages get a Content-Security-Policy (no inline or third-party scripts; Google Fonts allowed), plus `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` and HSTS (when `CLIENT_ORIGIN` is https).
- The session cookie is `HttpOnly`, `SameSite=Lax` and, in production, `Secure`.

## Database

```bash
cd backend
npx prisma migrate deploy       # production: apply migrations
npx prisma migrate status       # show applied/pending migrations
npx prisma migrate dev          # development only: create a migration after editing schema.prisma
npx prisma studio               # browse data (development)
```

Migrations live in `backend/prisma/migrations` and must be committed. Expired revoked-token rows are purged automatically every 6 hours.

### Removing test accounts

`npm run cleanup:test-data` deletes accounts that match **explicit** email domains or addresses, with all their notes, folders, tags and attachment files. It is a dry run unless `--confirm` is given, it matches nothing without criteria, and it refuses to delete when `NODE_ENV=production` unless `--allow-production` is also given. Back up first.

```bash
cd backend
npm run cleanup:test-data -- --domain t.dev --domain notespace.test             # preview only
npm run cleanup:test-data -- --domain t.dev --domain notespace.test --confirm   # delete
npm run cleanup:test-data -- --email someone@example.com --confirm
```

## Backup and restore

Backups need the PostgreSQL client tools (`pg_dump`, `pg_restore`) on `PATH`, or `PG_BIN` set to their folder. The scripts read `DATABASE_URL` (and `UPLOAD_DIR`) from `backend/.env` and pass credentials to the tools through environment variables only, so passwords never appear on the command line, in process lists or in the backup files.

### Back up

```bash
cd backend
npm run backup                          # → backend/backups/notespace-<timestamp>/
npm run backup -- /mnt/backups          # or a custom folder (or set BACKUP_DIR)
```

Each backup folder contains `database.dump` (pg_dump custom format, schema + data, including migration history), `uploads/` (copy of all attachment files) and `manifest.json`. Folders are created with owner-only permissions. Store copies off the server and restrict access: they contain all user data.

Schedule it, e.g. nightly with cron (and prune old folders yourself):

```cron
30 2 * * * cd /opt/notespace/backend && npm run backup -- /mnt/backups >> /var/log/notespace-backup.log 2>&1
```

### Restore

1. Stop the app.
2. Point `backend/.env` at the database to restore into (it can be a new, empty database).
3. Preview, then restore:

```bash
cd backend
npm run restore -- backups/notespace-<timestamp>              # dry run: shows source and target only
npm run restore -- backups/notespace-<timestamp> --confirm    # restore
npx prisma migrate deploy                                     # apply migrations newer than the backup
npm start
```

The database restore **replaces** the NoteSpace tables in the target database with the backup's contents (single transaction: it either fully succeeds or changes nothing). Attachment files are copied into `UPLOAD_DIR` without overwriting files that already exist.

Manual equivalent: `pg_restore --clean --if-exists --no-owner --dbname <db> database.dump` and copy `uploads/*` into `UPLOAD_DIR`.

## Tests

The API test suites run against live servers and create throwaway users (`@t.dev`) in the database. Run them against a development or scratch database, never production; remove the accounts afterwards with the cleanup script.

```bash
cd backend
AUTH_RATE_LIMIT=1000 npm start                                            # terminal 1 (suites register many users)
PORT=4100 TRUST_PROXY=1 AUTH_RATE_LIMIT=3 UPLOAD_QUOTA_MB=0.02 npm start  # terminal 2 (tiny limits for rate-limit/quota tests)
PORT=4200 AUTH_RATE_LIMIT=1000 VERSION_INTERVAL_MINUTES=0 VERSION_RETENTION=5 npm start  # terminal 3 (version tests)
npm test                                                                  # terminal 4
npm run test:versions
```

- `tests/api.test.mjs` – features and cross-user isolation.
- `tests/security.test.mjs` – JWT tampering, token revocation, CSRF, injection, IDOR on every resource, upload validation, quotas, rate limits, concurrency, pagination.
- `tests/versions.test.mjs` – version history: snapshots, duplicates, interval, listing, isolation, auth, validation, restore, concurrency races, retention, Trash and permanent deletion.
- `tests/production.test.mjs` – production server behaviour (static serving, caching, CSP, Secure cookie, CORS, startup validation). Start a server with `NODE_ENV=production CLIENT_ORIGIN=http://localhost:4300 PORT=4300` after building the frontend, then run `API_URL=http://localhost:4300/api CLIENT_ORIGIN=http://localhost:4300 npm run test:production`.

## Features

- **Auth** – register, log in, log out; bcrypt (cost 12) password hashing; HS256 JWT in an httpOnly, SameSite=Lax cookie, revoked server-side on logout; rate-limited auth endpoints; protected routes on client and server.
- **Dashboard** – greeting, note/folder/pinned/tag counts, pinned and recently modified notes, quick create, search.
- **Editor** – Tiptap with bold, italic, underline, strikethrough, inline code, H1–H3, bullet/numbered lists, checklists, quotes, dividers, links and images (toolbar, paste or drag-and-drop). Formatting is stored as HTML and restored exactly.
- **Auto-save** – 800 ms debounce, *Saving… / Saved / Save failed* status, automatic retry. Requests are serialized (only one in flight; newer edits are queued) and each save carries a revision number the server checks, so an older request can never overwrite newer text. Pending edits are flushed when you leave the page, close the tab or log out.
- **Organisation** – folders (create, rename, recolor, delete; notes are kept as unfiled), multi-tag notes with inline tag creation, pin/unpin, archive/unarchive, move between folders.
- **Lists** – grid or list view, grouped by recency, filter by folder and tag, sort; loads more as you scroll (60 at a time, with a *Load more* fallback). Right-click a note for its actions.
- **Search** – case-insensitive, literal (`%` and `_` are not wildcards) across titles, note text and tag names (`Ctrl/Cmd + K` opens the command palette; the search page has the full results).
- **Version history** – earlier versions of each note are saved automatically and can be previewed, compared with the current note and restored (see below).
- **Trash** – soft delete, restore, permanent delete, empty trash (also removes attachment files from disk).
- **Attachments** – PNG, JPEG, GIF, WebP and PDF up to 10 MB, per-user quota. Type is checked by MIME type and file signature; files get random names and are served only to their owner.
- **UI** – light/dark mode (remembers your choice), responsive layout with a mobile drawer, toasts, confirmation dialogs, loading and empty states.

## Version history

**What is saved.** When a save changes a note's title or content, the server first stores the state being replaced (title + full Tiptap HTML) as a version. To capture meaningful edits rather than keystrokes:

- identical saves, metadata changes (pin, folder, tags, archive) and blank notes create no version;
- a version identical to the newest one is never stored twice;
- during continuous editing at most one version is stored per `VERSION_INTERVAL_MINUTES` (default 10), which keeps the state from before each editing session.

**Retention.** Each note keeps its newest `VERSION_RETENTION` versions (default 50); older ones are deleted in the same transaction that adds a new version. Cleanup is scoped to that note and its owner, and never touches the note itself. Versions survive Trash and are deleted with the note when it is deleted permanently (or with the account).

**Restoring.** Open a note, then the history icon (or ⋯ → Version history). Pick a version to see a read-only preview or the line-by-line changes compared with the current note, then *Restore this version*. Before restoring, the app saves any pending edits, and the server:

1. locks the note row and checks the `baseRevision` sent by the client — if the note changed elsewhere it returns 409 and changes nothing;
2. saves the current state as a new version (so a restore can be undone);
3. replaces the title and content and bumps the revision.

Every title/content write (auto-save and restore) takes the same row lock and revision check, so concurrent saves and restores can never both apply. A database foreign key on `(noteId, userId)` guarantees a version always belongs to its note's owner.

## Design system

**Identity: "warm paper".** Warm neutral surfaces, one burnt-orange accent, note content set in an editorial serif (Newsreader) and interface chrome in Inter. The app frame is a quiet sidebar with a single raised sheet holding the current page, so every screen shares one structure: top bar (breadcrumbs, contextual actions, New note), then page content.

**Tokens** live in `frontend/src/index.css`, defined once for light and once for dark, so components never need `dark:` overrides:

| Group | Tokens |
| --- | --- |
| Colour | `sidebar`, `sidebar-hover`, `canvas`, `surface`, `surface-2`, `surface-3`, `line`, `line-strong`, `fg`, `fg-2`, `fg-3`, `fg-4`, `accent` (+`hover`, `text`, `soft`, `fg`), `danger`, `success`, `warning` (+`soft`, `text`), `scrim`. Text pairs meet WCAG AA in both themes |
| Typography | `font-sans`, `font-serif`; roles `title-page`, `title-note`, `label-section`; UI 12–14 px, editor body 17 px, note titles 30–42 px |
| Radius | `rounded-control` 8 px, `rounded-card` 12 px, `rounded-dialog` 16 px |
| Shadow | `shadow-xs`, `-sm`, `-md`, `-lg`, `-sheet` |
| Motion | 120–200 ms, decelerating (`animate-pop-in`, `-menu-in`, `-toast-in`, …); all disabled under `prefers-reduced-motion` |

**UI kit** (`frontend/src/components/ui`, imported from `components/ui`): `Button`, `IconButton` (always named, always has a tooltip), `Tooltip`, `Menu` / `MenuItem` / `MenuLabel` / `MenuSeparator`, `ContextMenu` + `useContextMenu`, `Modal` / `DialogHeader` / `DialogFooter`, `Field`, `Badge`, `TagBadge`, `FolderDot`, `Highlight`, `Logo`, `Notice`, `EmptyState`, `Spinner`, `PageLoader`, `NoteGridSkeleton`, `NoteListSkeleton`. Menus, tooltips and dialogs render in portals with fixed positioning, so they are never clipped and stay on screen at any width. Low-level CSS primitives (`btn`, `icon-btn`, `input`, `card`, `kbd`, `skeleton`) sit underneath in `index.css`.

**Shell components:** `AppLayout`, `Sidebar` (full, icon rail when collapsed, mobile drawer), `TopBar`, `CommandPalette`.

**Keyboard:** `Ctrl/Cmd + K` command palette (search notes, jump anywhere, run actions), `Ctrl/Cmd + \` collapse the sidebar, arrow keys / Home / End / Escape in menus and lists, Tab-trapped dialogs that return focus to their opener, right-click context menu on notes, and a "Skip to content" link.

Before/after screenshots are in `docs/ui/` (`saas-before`, `saas-after` for the latest redesign).

## Security notes

- User identity comes only from the verified JWT; every query is scoped by `userId`, and any folder/tag IDs sent by the client are verified to belong to the user.
- Request bodies, params and queries are validated with zod (unknown fields are stripped); errors use a consistent `{ error, details? }` JSON shape and never expose internal messages.
- CSRF: SameSite=Lax cookie plus an `Origin` check on every non-GET request.
- Note HTML is rendered only through the Tiptap schema, which drops scripts, event handlers, iframes, styles and `javascript:` links; image sources are limited to attachment URLs, http(s) and raster `data:` images. The API stores note HTML as written, so any other client that renders it must sanitize it.
- Attachments are served with `nosniff`, the stored MIME type and `Cache-Control: private, no-cache` (revalidated on every use, so access is always re-checked). SVG/HTML uploads are rejected.

## Project structure

```
backend/
  prisma/schema.prisma        # User, Note, NoteVersion, Folder, Tag, NoteTag, Attachment, RevokedToken
  prisma/migrations/
  src/
    index.js, app.js, config.js
    routes/index.js           # all REST routes + validation schemas
    controllers/              # auth, notes, folders, tags, attachments, dashboard
    services/noteService.js   # ownership checks, search text, purge helpers
    middleware/               # auth, validate, upload, rateLimit, error
    lib/                      # prisma client, HttpError
  scripts/                    # backup, restore, cleanup-test-data
  tests/                      # api, security, production suites
  uploads/                    # stored attachments (git-ignored)
frontend/
  public/                     # favicon, theme-init.js
  src/
    api/client.js             # axios instance + API helpers
    context/                  # Auth, Theme, UI (toasts/confirm), Workspace (folders/tags), Layout (shell actions)
    hooks/                    # useAutoSave, useNoteActions, useCreateNote
    components/ui/            # shared UI kit: Button, IconButton, Tooltip, Menu, Modal, Field, feedback states
    components/               # AppLayout, Sidebar, TopBar, CommandPalette, NoteCard, HistoryDialog, dialogs, editor/
    pages/                    # AuthPage, Dashboard, NotesPage, NotePage
```

## REST API

All endpoints are under `/api`; everything except register/login/logout/health requires authentication.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Liveness + database check |
| POST | `/auth/register`, `/auth/login`, `/auth/logout` | Session |
| GET | `/auth/me` | Current user |
| GET | `/dashboard` | Stats, pinned and recent notes |
| GET | `/notes?view=all\|pinned\|archived\|trash&folderId=&tagId=&q=&sort=&limit=&offset=` | List/search (returns `{ notes, hasMore }`) |
| POST | `/notes` | Create |
| GET / PATCH | `/notes/:id` | Read / update (title, content, folderId, tagIds, isPinned, isArchived, baseRevision) |
| DELETE | `/notes/:id` | Move to Trash |
| POST | `/notes/:id/restore` | Restore from Trash |
| DELETE | `/notes/:id/permanent` | Delete forever (must be in Trash) |
| DELETE | `/notes/trash` | Empty Trash |
| POST | `/notes/:id/attachments` | Upload (multipart field `file`) |
| GET / DELETE | `/attachments/:id/file`, `/attachments/:id` | Download / delete |
| GET | `/notes/:id/versions` | Version list, newest first (`{ versions: [{ id, title, createdAt, excerpt, words }] }`) |
| GET | `/notes/:id/versions/:versionId` | One version with full content (`{ version }`) |
| POST | `/notes/:id/versions/:versionId/restore` | Restore; body `{ baseRevision }` (required). Returns `{ note }`, or 409 if the note changed |
| GET / POST / PATCH / DELETE | `/folders`, `/folders/:id` | Folders |
| GET / POST / PATCH / DELETE | `/tags`, `/tags/:id` | Tags |

## Known limitations

- Version history stores full copies (not diffs), so storage per note is up to `VERSION_RETENTION` × note size. Attachments are not versioned: restoring a version restores the text and image references, not deleted attachment files.
- Single-instance design: the login rate limiter is in memory and attachments are on local disk. To run several app instances, move rate limiting to a shared store (e.g. Redis) and attachments to shared/object storage.
- The app and API must share one origin (the frontend calls `/api` relatively); hosting them on different domains is not supported.
- No real-time multi-tab sync: if the same note is edited in two tabs, the second tab's save is rejected with a conflict and asks you to reload, instead of merging the edits.
- No password reset, email verification or "log out everywhere".
- If the session expires while a note has unsaved edits, those edits are lost when the app returns to the login page.
- Deleting an attachment that is embedded in a note leaves a broken image in that note.
- The upload quota is checked before writing, so several simultaneous uploads can exceed it by up to 10 MB each.
- Search uses `ILIKE` with indexes on the per-user filters only; for very large accounts add a `pg_trgm` GIN index on `title`/`plainText`.
- Backups have no built-in retention or encryption; prune and encrypt them with your own tooling.
- `npm audit` reports a `deepmerge-ts` advisory inside Prisma's CLI config loader (only reads local config files, not request data); fixing it requires a major Prisma upgrade.

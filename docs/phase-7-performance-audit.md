# Performance and responsiveness (Phase 7)

Measured on the local production build (Vite 8) and development database; no synthetic load beyond the
existing suites.

## Frontend bundle (production build, gzip)

| Chunk | Loaded | Size |
| --- | --- | --- |
| `index` (app shell, dashboard, notes list, sidebar) | every page | 91.6 kB / 26.9 kB gzip before → 96.8 kB / 28.6 kB gzip after (demo cards, daily-note links, dates helper; the template picker, 2.0 kB gzip, is lazy-loaded) |
| `core` (React, router, axios) | every page | 102.7 kB |
| `editor` (Tiptap) | only when a note or the landing editor demo opens | 145.5 kB |
| `DailyPage` | `/daily` only | 2.2 kB |
| Fonts | self-hosted WOFF2, only the weights used | — |

Route splitting is already in place for note, settings, landing, legal and auth-recovery pages. The new
daily page and template picker are split as well. Nothing in Phase 7 added a dependency.

## Server and database

- **Notes list:** paginated (`limit` ≤ 200, `hasMore`). Excerpts are cut in SQL (`left(plainText, 240)`),
  so lists never load whole notes. The index is (userId, deletedAt, isArchived, updatedAt).
- **Search:** case-insensitive `ILIKE` on title, plain text and tag names within one user's notes. This is
  a per-user scan, fine for personal notebooks (thousands of notes); full-text search would need a
  `tsvector` index and is a later step.
- **Daily calendar:** one query per visible month, using the (userId, dailyDate) unique index.
- **Demo limits** cap the rows and bytes any shared account can create.
- **Serverless:** a cold start plus 60 concurrent requests on one instance with pooled connections are
  covered by `deploy.test.mjs`. Exports stream and are capped (`EXPORT_MAX_MB`).

## Responsive checks (this phase)

At 375, 390, 768, 1024 and 1440 px, the home page, notes list, a note in the editor, settings and the
new daily page have **no horizontal overflow** (`scrollWidth` equals the viewport). The template
dialog and the daily calendar were inspected at 375 px. Two fixes came out of this: the template dialog
got its padding, and the demo banner was shortened for phones.

## Not measured

Real phones, slow-network throttling, and memory use in long editing sessions. Only Chromium was used.

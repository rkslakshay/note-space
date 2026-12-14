# Known limitations (after Phase 7)

## Security and privacy

- **Not end-to-end encrypted.** The server operator can read notes. E2EE remains a separate project
  (spec 1.4), blocked on independent cryptographic review.
- **Open registration** has only per-IP rate limits; anyone can create accounts and use up to the
  per-account quotas. There's no CAPTCHA and no email verification, by design ($0, no verification).
- **Demo accounts** (if enabled) show whatever visitors write to other visitors until the daily reset.
  There's no moderation.
- **Prisma CLI advisories** were fixed in Phase 7.6 with npm `overrides`. Remove them when Prisma depends on patched versions itself, and re-check after every Prisma upgrade.
- No third-party penetration test. No security certification is claimed.

## Reliability and operations

- **No automatic backups** on Supabase Free; backups are manual (`docs/phase-7-data-recovery.md`).
- **Free-tier pausing:** Supabase pauses after a week without activity, and Vercel blocks usage beyond
  quota until the 30-day window ends. There's no uptime guarantee.
- **The cron runs once a day** with ±59 minutes of precision. If the deployment is blocked, neither
  maintenance nor the demo reset runs.
- **Email** (two-step sign-in, password reset) works only with Mailjet configured and verified.
  Delivery from a free webmail sender isn't guaranteed.
- No paid monitoring: health is checked with `/api/health` and the Vercel and Supabase dashboards (see
  the launch checklist, Operations).

## Product

- **Markdown:** export per note only; no import yet (it would need a parser and sanitisation). Whole-account
  export is a JSON+files ZIP.
- **Drawing/handwriting:** not built. It needs a new editor node type, a stored format (for example SVG
  or stroke JSON), pointer/pen handling on phones and accessibility work. A canvas inside Tiptap is
  feasible without paid dependencies, but not as a small, safe change.
- **Search** is substring matching, not ranked full-text search.
- **Daily notes** use the browser's local date; changing time zones changes which day "today" is
  (intended), and the calendar starts weeks on Monday.
- Only Chromium was tested; no real phones; no slow-network measurement.

## Offline design (not implemented)

Goal: read and write with no connection, without ever silently overwriting server data.

1. **Local store:** IndexedDB per account (note copies, folders, tags, plus an outbox of pending changes).
   It is cleared on logout and on account switch, as the current drafts are.
2. **Encryption at rest:** without E2EE, local copies are only as safe as the device. Web Crypto could
   encrypt them with a key derived at sign-in, but a key that must be available offline lives on the
   same device, so this protects against casual disk reads only. State that plainly in the UI.
3. **Sync queue:** each pending change records the note id, the fields changed and the `revision` it was
   based on. On reconnect the queue replays in order through the existing API.
4. **Conflicts:** the server already refuses stale revisions (409). Offline edits that conflict become a
   **conflicted copy** (a new note, or a version in history) shown to the user, never a silent
   overwrite in either direction.
5. **Multiple devices:** each device has its own queue; the server's revision is the order. Deletions
   while offline go to Trash, never permanent.
6. **Data-loss risks:** browser storage eviction (ask for `navigator.storage.persist()`); logging out with
   pending changes (warn and block); quota errors. Attachments stay online-only at first.
7. **Prerequisites:** a service worker and offline shell (the CSP needs `worker-src 'self'`), and a
   decision on E2EE first, since encryption changes what is stored locally.

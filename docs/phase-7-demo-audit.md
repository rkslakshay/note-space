# Demo account audit (Phase 7)

Three shared accounts: `maya@`, `leo@` and `sam@demo.notespace.test`, with password
`try-notespace-demo`. **The credentials are public and treated as permanently compromised.** Everything
below is enforced on the server; the UI only explains it.

## How a demo account is recognised

`requireAuth` reads the account's email from the database, using the user id in the verified JWT, and sets
`req.isDemo` when it is one of the three listed addresses (`backend/src/lib/demo.js`). Nothing in the
request (body, headers, cookies, ids) can set or clear it. The listed addresses are **reserved**:
registration refuses them. Other addresses on the same domain are ordinary accounts.

## What demo visitors cannot do (all return 403 unless noted)

| Action | Route | Test |
| --- | --- | --- |
| Change the password | `POST /account/password` | `demo.test.mjs` |
| Change the display name | `PATCH /account/profile` | ✓ |
| Change the email | no route exists (email change was removed in Phase 5) | n/a |
| Request a password reset | `POST /auth/password/forgot` → 400 | ✓ |
| Enable or disable two-step sign-in, regenerate recovery codes | `/account/security/challenge`, `/account/mfa/*` | ✓ |
| Sign out other visitors | `POST /account/sessions/revoke-others`, `DELETE /account/sessions/:id` | ✓ (other visitor's session still works) |
| Delete the account | `DELETE /account` | ✓ |
| Lock others out with wrong passwords | per-account login limit skipped for demo addresses; per-IP limit still applies | ✓ (12 wrong tries, then a correct sign-in succeeds) |
| Read or edit other users' data | every query is scoped to `req.userId` (existing design) | ✓ (404 for an ordinary user's note) |
| Overwrite another visitor's edit | text edits need `baseRevision`; a stale or missing one → 409 | ✓ |

Ordinary accounts are unaffected: profile changes and saves without `baseRevision` behave as before
(tested).

## Limits for demo accounts

| Resource | Demo | Normal |
| --- | --- | --- |
| Notes (including archived and trashed) | 100 | unlimited |
| Folders / tags | 30 / 50 | unlimited |
| Characters per note | 100,000 | 2,000,000 |
| Versions kept per note | 10 | `VERSION_RETENTION` (50) |
| Attachments, all together | 20 MB | `UPLOAD_QUOTA_MB` |
| Session length | 4 hours | 7 days |

Worst case per demo account before a reset: about 10 MB of note text, about 100 MB of history and 20 MB
of files, which stays under the free tiers for three accounts. Exports are limited per account per
hour (`EXPORT_RATE_LIMIT`), so visitors share one export allowance per demo account; that is acceptable.

## Concurrent use (tested with two sessions on one account)

- Both visitors can sign in at once; neither can end the other's session.
- **Simultaneous edits:** the first save wins. The second, based on the old revision, gets 409, and the
  editor shows its existing "changed elsewhere" state. Nothing is silently overwritten.
- **Version history:** snapshots work as for normal notes, capped at 10 per note.
- **Folders/tags:** shared, so one visitor's rename is visible to the other. This is expected for a shared
  account and disclosed in the banner.
- **Session expiry:** after 4 hours the cookie and token expire.
- **Reset during editing:** the reset increments `tokenVersion`, so every visitor's next request gets 401
  and the app returns to sign-in. Unsaved text in the open editor is lost, as the banner warns.

## Reset (`backend/src/services/demoReset.js`)

- **Scope:** looks up only the three listed addresses and refuses anything else; every write is scoped
  to those users' ids.
- **Atomic per account:** one database transaction. A failure leaves that account as it was and doesn't
  stop the others.
- **Files:** removed only after the transaction commits. A file that can't be removed is left for the
  orphan clean-up that runs in the same maintenance job.
- **Sessions:** the session list is cleared and `tokenVersion` incremented.
- **Idempotent:** a second run gives identical counts (no duplicates).
- **Tests:** `tests/demoReset.test.mjs` (17 checks). An ordinary account with notes, a folder, a tag, a
  version, an attachment file, a session and a security event is byte-identical before and after two
  resets.

**Automatic daily reset:** the existing Vercel cron (`/api/cron/maintenance`, once a day,
`CRON_SECRET`-protected, $0) calls it while `DEMO_ACCOUNTS=true`. A long-running server does the same
every 24 h. There is no public reset endpoint.

Limitations of the cron: Vercel Hobby crons run once a day with ±59 minutes of precision. If the
deployment is paused or over quota, the reset doesn't run. Until then the limits above still bound what
visitors can store. `npm run demo:seed` resets by hand.

## Is it safe for public production use?

**Yes, with conditions.** The design survives public credentials, but turning it on is your decision:
1. Set `DEMO_ACCOUNTS=true` and run `npm run demo:seed` against production (needs your approval).
2. Accept the residual risks:
   - visitors can post offensive or illegal text that other visitors see until the next reset (there is no moderation);
   - visitors can use the demo to probe the app;
   - demo traffic counts against the free-tier quotas.

Demo accounts stay **off by default in production**.

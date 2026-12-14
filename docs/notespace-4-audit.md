# NoteSpace 4.0 — audit, end-to-end encryption design and roadmap

Written 29 November 2026 against the working tree of `v3-product-experience` (`418b25a`), whose files are
identical to the published `v3-release` (`c09a42a`). Audit and planning only: no application code, schema,
dependency, migration, branch or deployment was changed. This file is new and uncommitted.

Evidence labels used below: **verified** (checked in the repository or by running it today),
**documented** (from a primary source read today), **unverified** (believed, not checked today).

---

## 1. Current project assessment

### Complete and verified today
- All nine backend suites pass: **726/726** (API 53, security 60, versions 59, production 21, account 164,
  serverless 101, two-step sign-in 115, password recovery 93, deployment readiness 60). Frontend build passes.
- Authentication: bcrypt, JWT in httpOnly cookies with `jti` revocation and per-user `tokenVersion`, session
  list, optional email two-step sign-in, recovery codes, password reset with fixed-time identical answers,
  CSRF origin check, database-backed rate limits.
- Data isolation: every query scoped by `userId`; cross-account access to notes and files returns 404 (tests).
- Editor safety: stored HTML is only rendered through Tiptap's schema, never `innerHTML`
  (`components/editor/ReadOnlyContent.jsx`); images restricted by an allowlist (`extensions.js`); the
  installed `@tiptap/extension-link` 3.32.2 **blocks** `javascript:`, `JaVaScRiPt:`, leading-space and
  tab-obfuscated `javascript:`, `data:` and `vbscript:` URLs (run today).
- Supabase Data API lockdown: Row Level Security on every table (migration `close_data_api`), health check
  fails loudly for a role that can't bypass it (tested locally against PostgreSQL, not on Supabase).
- `npm audit`: frontend 0 vulnerabilities; backend 4 "high", all inside the Prisma CLI's config loader
  (`deepmerge-ts`, `effect`, via `@prisma/config`), fixed only by the Prisma 7 major upgrade.

### Incomplete
- **Not deployed.** No Vercel or Supabase project exists; production behaviour is untested.
- **No end-to-end encryption.** Every note title, body, version, folder name, tag name, attachment file name,
  MIME type and attachment file is stored in plaintext (schema verified: `Note.title/content/plainText`,
  `NoteVersion.title/content`, `Folder.name`, `Tag.name`, `Attachment.originalName/mimeType`).
- No import (export exists). No offline mode (no service worker). Trash is never purged automatically
  (only on "empty trash" / permanent delete; verified in `maintenance.js`).
- No frontend automated tests at all (`frontend/package.json` has no test script); browser checks so far were
  manual. No ESLint configuration (ESLint 10 is installed but has no `eslint.config.*`).

### Not verified
- Real Vercel runtime, real Supabase pooler/Storage/RLS behaviour, real Mailjet delivery.
- Behaviour on Safari and Firefox and on real phones (only a Chromium-based pane was used).
- NIST SP 800-38D's limit for random GCM IVs (2^32 messages per key) could not be extracted from the PDF
  today; it is quoted from memory and labelled **unverified**. The design below does not depend on it.

---

## 2. End-to-end encryption architecture proposal

### 2.1 Threat model

| # | Threat | Protected by the proposed E2EE? |
| --- | --- | --- |
| 1 | Database compromise (SQL injection, leaked credentials) | **Yes** for content: only ciphertext and wrapped keys are stored. Offline guessing of a weak password against the stored wrapped key remains possible (mitigated by Argon2id). |
| 2 | Database administrator / Supabase staff | **Yes** for content. Metadata in §2.6 stays visible. |
| 3 | Backend/server compromise (passive) | **Yes**: the server never receives keys or plaintext. |
| 3b | Backend compromise (active, serving altered JavaScript) | **No.** Whoever controls the code the browser runs can read keys and plaintext. See §2.9. |
| 4 | Storage provider compromise | **Yes**: attachments are encrypted before upload, names and types included. |
| 5 | Stolen database backups | **Yes** for content; same offline-guessing caveat as #1. |
| 6 | Network interception | Already covered by HTTPS/HSTS; E2EE adds a second layer. |
| 7 | Stolen session cookie | **Partly**: a cookie alone gives ciphertext only. A live XSS in the page is not stopped. |
| 8 | Malicious or compromised browser extension | **No.** Extensions with page access can read the DOM and keys. |
| 9 | XSS / injected script | **No** once it runs: it can use the in-memory key. Prevention (CSP, Trusted Types, schema-only rendering) is the defence. |
| 10 | Compromised frontend delivery (Vercel, GitHub, npm package) | **No.** Same as 3b. Mitigations reduce, not remove, this risk. |
| 11 | Brute force against the password protecting keys | **Raised cost**: Argon2id with memory hardness, per-user salt, server-side rate limits on login (online guessing). Offline guessing after a database leak is bounded only by password strength. |
| 12 | Lost device | **Yes** if the device holds no unlocked key; with "keep unlocked on this device" it is as safe as the device's own lock. |
| 13 | Forgotten password | Account access: email reset (as today). **Data**: only with the recovery key. Without it, recovery is cryptographically impossible. |
| 14 | Multi-device | Supported: any device that knows the password (or recovery key) unwraps the master key. |
| 15 | Account deletion | Server deletes ciphertext and wrapped keys; copies in backups stay unreadable without the user's password or recovery key. |

Out of scope (stated, not claimed): compromised operating systems, keyloggers, screen capture, a user who
shares their password, and timing/size side channels beyond those addressed in §2.6.

### 2.2 Algorithms (and why)

| Purpose | Choice | Why |
| --- | --- | --- |
| Content encryption | **AES-256-GCM** via Web Crypto (`crypto.subtle.encrypt`) | Authenticated encryption, native and constant-time in every current browser (MDN's supported-algorithms table lists AES-GCM), no dependency. ChaCha20-Poly1305 is not in Web Crypto and would need a JS library. |
| Nonces | 96-bit IV from `crypto.getRandomValues` per encryption; **each item has its own random key** | Per-item keys keep the number of encryptions per key tiny, far below any random-IV bound, with no counter state to sync between devices. |
| Associated data | `ns|v1|<type>|<userId>|<recordId>|<field>` | Binds every ciphertext to its owner, record and field, so a server can't swap a title into another note or another user's body without decryption failing. |
| Key wrapping | **AES-KW** (RFC 3394) via `wrapKey`/`unwrapKey` for keys; AES-GCM for the master key under password/recovery keys | Native (MDN lists AES-KW); deterministic and integrity-protected for key-only payloads. |
| Subkeys | **HKDF-SHA-256** (native) from the master key: `items`, `meta`, `blind`, `drafts` | One secret, independent keys per purpose. |
| Password → key | **Argon2id**, m = 64 MiB, t = 3, p = 1 (minimum accepted: OWASP's m = 19 MiB, t = 2, p = 1), 16-byte random salt per user, parameters stored with the wrapped key | Memory-hard, the modern standard (OWASP Password Storage Cheat Sheet, read today). It is client-side, so it must resist offline GPU guessing after a leak; 64 MiB is affordable on phones. Not in Web Crypto: MDN lists only PBKDF2/HKDF; WICG's "Modern Algorithms" draft defines Argon2 but is an unofficial community report with no implementation requirement. |
| Argon2id implementation | **hash-wasm** (WebAssembly, MIT), self-hosted in the bundle, pinned exact version | Its README states Argon2id v1.3 compiled from C, and benchmarks ~2× faster than argon2-browser. **No audit statement** found. `@noble/hashes` has Argon2id but its README says Argon2 was **not** in the Cure53 audit and "can't be fast in JS". Mitigation: RFC 9106 known-answer tests in CI and on first use. |
| Fallback | None. PBKDF2-SHA-256 at 600,000 iterations (OWASP) is the documented **emergency** alternative if WebAssembly were unusable; offering both creates a downgrade path, so it is not offered by default. | |
| Randomness | `crypto.getRandomValues` / `generateKey` only | CSPRNG. |
| Payload format | `{ v: 1, alg: "A256GCM", iv, ct }` as bytes (`bytea`), the version byte first | Allows upgrades; `bytea` avoids base64's 33% storage overhead. |

Required CSP change: WebAssembly compilation needs `'wasm-unsafe-eval'` in `script-src` (it still forbids JS `eval`).

### 2.3 Key hierarchy

```
password ──Argon2id(salt, params)──▶ 64 bytes
                                      ├─ HKDF "auth"  ─▶ authSecret  ──▶ sent to the server instead of the password (server bcrypts it, as today)
                                      └─ HKDF "kek"   ─▶ passwordKEK  (never leaves the browser)
recovery key (128 random bits, shown once) ─HKDF─▶ recoveryKEK

Account Master Key (AMK, 256-bit random, non-extractable after unwrap)
  ├─ stored twice on the server: AES-GCM(passwordKEK, AMK) and AES-GCM(recoveryKEK, AMK)
  ├─ HKDF "items" ─▶ wraps each note's data key (DEK)
  ├─ HKDF "meta"  ─▶ folder names, tag names, user-level encrypted settings
  ├─ HKDF "blind" ─▶ HMAC blind index for folder/tag name uniqueness
  └─ HKDF "drafts"─▶ encrypts local unsaved drafts

Note DEK (random per note) ─▶ title, body, preview, versions of that note; wraps each attachment's file key
Attachment file key (random per file) ─▶ file chunks and the file's name/type/size metadata
```

Consequences: the server never sees the password (only `authSecret`), so it can never derive `passwordKEK`;
changing the password only re-wraps the AMK; rotating the AMK only re-wraps DEKs (no content re-encryption);
per-note DEKs keep a future "share one note" feature possible without exposing the rest.

**Pre-login salt**: the client must fetch the user's salt and parameters before deriving. For unknown emails
the server returns a deterministic fake salt (`HMAC(server secret, email)`) and the same parameters, so the
endpoint does not reveal which addresses exist. It is rate-limited like login.

### 2.4 Account recovery versus data recovery

| Situation | Account access | Encrypted data |
| --- | --- | --- |
| Knows password | Yes | Yes |
| Forgot password, has email | Yes (email reset, then optional two-step) | **Only with the recovery key**: after the reset, the app asks for it, unwraps the AMK and re-wraps it under the new password |
| Forgot password, has recovery key but not email | No (no account reset without email), unless still signed in on a device | Yes, if signed in somewhere |
| Lost both password and recovery key | Yes via email | **Impossible** — the data is cryptographically unrecoverable. The app offers to start a new empty vault and delete the old ciphertext, with explicit confirmation. |

A password reset must never silently create a new master key: the old wrapped AMK is kept until the user
either recovers it or explicitly chooses to start over. This also changes the security of email: today,
controlling a user's inbox gives full access; with E2EE it gives access to an account whose content stays
encrypted unless the attacker also has the recovery key.

Two-step sign-in and its recovery codes remain **authentication** factors only; they never protect keys.

### 2.5 Devices and sessions
- Any device: sign in → pre-login salt → derive → server checks `authSecret` (and two-step if on) → client
  downloads the wrapped AMK and unwraps it locally. No device enrollment ceremony is needed.
- The unwrapped AMK lives in memory as a **non-extractable** `CryptoKey`. After a reload the app shows an
  "unlock" screen (password only, the session cookie is still valid). Optional "Keep unlocked on this device":
  stores the non-extractable key in IndexedDB (usable by same-origin script, not readable as bytes), cleared on
  logout and on "sign out everywhere".
- "Lock now" and an idle auto-lock (e.g. 30 minutes, configurable) clear keys from memory.

### 2.6 What the server can still see (metadata)

| Stays visible | Why | Reduction |
| --- | --- | --- |
| Email, display name | Sign-in, emails | Name could be encrypted; emails would then say "Hi" without a name |
| Record ids, created/updated times, revision numbers | Sync, conflict detection, ordering | — |
| Pinned / archived / trashed flags, folder and tag **membership** (ids) | Server-side filtering and paging | Could all be encrypted for a fully client-side model; proposed to keep for simplicity |
| Counts of notes, folders, tags, attachments | Free-tier quotas, dashboard | — |
| Ciphertext sizes | Unavoidable | Pad bodies to 256-byte buckets and files to 4 KiB |
| Folder colour, theme and list preferences | UI | Low sensitivity |
| Security log (event type, user agent) | Account security | — |

Not visible: titles, bodies, previews, version content, folder and tag names, attachment names, types,
contents and exact sizes (padded), search terms.

### 2.7 Encrypting every piece of content

| Data | Today | Proposed |
| --- | --- | --- |
| Note title, body (Tiptap HTML) | Plaintext columns | Encrypted with note DEK (`titleCt`, `bodyCt`) |
| `plainText` (search, excerpts) | Server-derived plaintext | Removed; client computes a preview, stored encrypted (`previewCt`) |
| Versions | Plaintext copies | Encrypted with the note's DEK; "unchanged" detection via a client-computed keyed hash (`HMAC(blind key, title ‖ body)`), which reveals only whether two versions are equal |
| Folder / tag names | Plaintext, `@@unique([userId, name])` | Encrypted with `meta` key; uniqueness via `nameBlind = HMAC(blind key, normalised name)`, unique per user (leaks only equality within the user's own names) |
| Attachment file | Plain object in storage | Chunked AES-GCM (§2.8) |
| Attachment name, MIME type, size | Plaintext columns | Encrypted metadata blob; server keeps padded ciphertext size only |
| Trash / archive | Flags on notes | Unchanged flags; content already encrypted |
| Export | Server-built ZIP of plaintext | Built in the browser; plus an "encrypted backup" option |
| Local drafts | **Plaintext in `sessionStorage`** (`useAutoSave.js`, verified) | Encrypted with the `drafts` key, or memory only |
| Logs, errors | No bodies logged (verified in production access log) | Keep; add tests that ciphertext and keys never appear |

### 2.8 Attachments
- New random file key per attachment. Chunk size 64 KiB. Each chunk: AES-GCM with IV = 8 random bytes (per
  file) ‖ 32-bit chunk counter; AAD = header ‖ chunk index ‖ "last" flag. This is the STREAM construction
  (as used by `age`): chunks can't be reordered, dropped or truncated without failing.
- Header (version, chunk size, IV prefix) is the first bytes of the object. Filename, MIME type and real size
  are in the encrypted metadata, wrapped with the note DEK.
- Upload: encrypt in the browser, `PUT` ciphertext to the existing signed upload URL as
  `application/octet-stream`. Files are capped at 10 MB, so building the ciphertext in memory is acceptable;
  decryption streams chunk-by-chunk from `fetch()` into a `Blob`.
- Images in notes: the editor stores an attachment id, not a URL; a node view resolves it to a decrypted
  `blob:` URL. CSP gains `blob:` for `img-src`.
- **Changes forced by E2EE**: the bucket's `allowed_mime_types` must allow `application/octet-stream`; the
  server can no longer check file signatures (`matchesSignature` in `attachmentsController.js`) and checks
  only size and the format header. Acceptable: files are only ever returned to their owner.

### 2.9 XSS and frontend integrity (the real limit of browser E2EE)
A browser app re-downloads its code on every visit. Anyone able to change that code — a compromised Vercel
account, GitHub account, CI, or npm dependency — can ship a version that sends keys or plaintext elsewhere,
and users will not notice. E2EE in a web app therefore protects against *data at rest* compromise, not
against a malicious *code* update. Mitigations, none complete:
1. Strict CSP (see findings M1/M2): `script-src 'self' 'wasm-unsafe-eval'`, `connect-src` limited to the app
   and **the one** Supabase project, `img-src 'self' data: blob:` (no remote images, or an opt-in click-to-load).
2. **Trusted Types** (`require-trusted-types-for 'script'`): MDN marks it Baseline 2026, available in current
   browsers since February 2026. Blocks string-to-DOM sinks.
3. No third-party scripts or styles at runtime: self-host the fonts (Google Fonts today).
4. Locked dependency versions (lockfiles already), minimal dependencies, review of every dependency change,
   2FA on GitHub/Vercel/npm accounts, protected production branch.
5. Publish build hashes per release so technically minded users can compare; optional (free) reproducible
   build documentation. A browser extension that pins code hashes is possible later but not proposed now.
6. Keys never in `localStorage`/`sessionStorage`; non-extractable `CryptoKey`s; clipboard never touched by
   the app except the explicit "copy recovery key/codes" buttons.

---

## 3. Existing feature compatibility

| Feature | Effect of E2EE | Approach |
| --- | --- | --- |
| Registration | Adds key setup and recovery-key step | Generate AMK in browser; recovery key shown once with "I saved it" confirmation; still immediately usable, no email verification |
| Login | Password no longer sent; `authSecret` instead | Pre-login salt endpoint; legacy accounts upgrade on next login |
| Two-step sign-in, recovery codes | Unchanged (authentication only) | — |
| Password change | Re-wrap AMK, new `authSecret` | Client-side; server stores new bcrypt(authSecret) and new wrapped AMK atomically |
| Password reset (email) | Restores account, not data | Recovery-key step after reset (§2.4) |
| Dashboard | Counts fine; titles/previews decrypt in the browser | Client decrypt |
| Note list, paging by date | Works (dates are metadata) | — |
| Sort by title | Server can't sort | Client sorts (load list metadata) |
| Search | Server can't search | Client-side index over decrypted titles, previews and bodies, kept in memory |
| Folders, tags, filtering | Filtering by id works; names encrypted | Blind index for uniqueness |
| Pin, archive, trash, restore | Unchanged flags | — |
| Autosave, conflicts | Encrypt each save; `revision` still detects conflicts | Encrypt drafts too |
| Version history, diff, restore | Diff already runs client-side (`utils/diff.js`) | Encrypted versions; restore copies ciphertext (AAD binds note+field, not version) |
| Attachments | Encrypted chunked format | §2.8 |
| Export | Must move to the browser | Client ZIP (plaintext) + encrypted backup |
| Import | Doesn't exist | Add in browser (Markdown/HTML/ZIP), encrypt before upload |
| Account deletion | Unchanged; also deletes wrapped keys | — |
| Sessions, security log | Unchanged | Add "keys unlocked" events? No: avoid logging key events with detail |
| Offline | Not supported today | Later: encrypted IndexedDB cache |
| Daily maintenance / orphan sweep | Works on ids and object keys | — |

---

## 4. Security findings

### Verified (present in the code or configuration today)

| Sev. | Finding | Evidence | Remediation |
| --- | --- | --- | --- |
| **High** (by design) | All user content is stored in plaintext; anyone with database or bucket access can read it | Schema columns listed in §1 | The E2EE roadmap |
| Medium | Production CSP allows `connect-src https://*.supabase.co`: any script running in the page could send data to *any* Supabase project | `vercel.json` | Pin to the project's exact origin (`https://<ref>.supabase.co`), configured at deploy |
| Medium | `img-src … https:` lets notes load any remote image: reveals the reader's IP and open times to third parties, and is an exfiltration channel for injected script | `vercel.json`, `SafeImage` allows `https?://` | Allow only `'self' data: blob:`; remote images click-to-load or removed |
| Low (High under E2EE) | Unsaved drafts are kept in plaintext in `sessionStorage` | `hooks/useAutoSave.js:96` | Encrypt with the drafts key or keep in memory |
| Low | Fonts loaded from Google Fonts: a third-party request on every visit (privacy) and a CSS supply-chain dependency | `frontend/index.html:9-11`, CSP `style-src`/`font-src` | Self-host the two fonts (free; OFL licence) |
| Low | Backend `npm audit`: 4 high in the Prisma CLI config loader | `npm audit` today | Build-time only, not reachable from requests; plan the Prisma 7 upgrade |
| Low | Registration reveals existing emails (`409`) | Known, documented | Inherent without email verification; rate-limited |
| Low | Trash is never purged automatically | `maintenance.js` | Optional 30-day trash retention (user-visible setting) |
| Info | No frontend tests, no lint config | `frontend/package.json` | §6 |
| Info | Health endpoint is public and reports database state | `app.js` | Acceptable; no details exposed |

### Theoretical (no known exploit; worth tracking)

| Sev. | Risk | Note |
| --- | --- | --- |
| High | Malicious frontend update reads keys (§2.9) | Inherent to browser E2EE; mitigations listed |
| Medium | Account takeover by whoever controls a user's (unverified) email | By design; E2EE limits the damage to account access, not content |
| Medium | Supabase Free has no backups; Vercel Hobby pauses (and per its docs stays paused) when over quota | Operational; user-run backups (`npm run backup`) and staying far below quotas |
| Low | 7-day sessions without idle timeout | Auto-lock under E2EE addresses the content side |
| Low | Rollback attack: an active server could serve an *older* valid ciphertext of the same note | Partly detectable by the client tracking the highest revision seen per note |

No Critical finding was verified. Everything previously fixed (Data API lockdown, reset limits, email
lifecycle) remains covered by passing tests, locally only.

---

## 5. Product improvements (priority order)

| # | Improvement | Problem / benefit | E2EE | $0 | Effort | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | End-to-end encryption | Content readable by operators and in leaks | — | Yes (Web Crypto + one small WASM lib) | Large | **P0** |
| 2 | Recovery kit (printable recovery key + instructions) | Users must not lose data | Required | Yes | Small | P0 (with 1) |
| 3 | Import (Markdown, HTML, NoteSpace ZIP) | No way in; lock-in risk; needed for encrypted backups | Compatible (client-side) | Yes | Medium | P1 |
| 4 | Encrypted backup + restore | Supabase Free has no backups | Compatible | Yes | Medium | P1 |
| 5 | Tighter CSP, Trusted Types, self-hosted fonts | Biggest practical E2EE defence | Required | Yes | Small | P0 |
| 6 | Lock screen, idle auto-lock, "keep unlocked" opt-in | Lost/shared devices | Required | Yes | Small | P0 (with 1) |
| 7 | Trash auto-purge (30 days, configurable) | Unbounded growth on 500 MB free DB | Compatible | Yes | Small | P2 |
| 8 | Frontend tests (Node's built-in `node:test` for pure modules; browser journeys scripted) | No automated UI coverage; crypto code must be tested | — | Yes, no new dependency for unit tests | Medium | P0 (crypto), P2 (UI) |
| 9 | Offline reading/editing with an encrypted IndexedDB cache and sync queue | Notes unavailable without network | Compatible (cache stores ciphertext) | Yes | Large | P3 |
| 10 | Note links / backlinks (`[[note]]`) | Common in modern note apps | Client-side resolution | Yes | Medium | P3 |
| 11 | Usage meter in Settings (storage, notes) vs free-tier quotas | Users hit hidden limits | Sizes are metadata | Yes | Small | P2 |
| 12 | Remote images click-to-load | Privacy | Compatible | Yes | Small | P1 (with 5) |

Deliberately **not** recommended now: collaboration/sharing (doable later with per-note keys, but large),
AI features (would need sending plaintext somewhere), full-text server search (incompatible with E2EE).

---

## 6. Technical debt
1. No frontend automated tests or lint config — add before crypto work.
2. Server-side HTML-to-text parsing with regexes (`htmlToText`) — becomes obsolete with E2EE (moves to the client, through the editor schema).
3. Server-built export (`exportController.js`, custom `lib/zip.js`) — moves to the browser; the ZIP writer can be shared.
4. Prisma 6 → 7 major upgrade pending (clears the audit findings).
5. Test runners live outside the repo; add `npm run test:all` (backend) so anyone can run the nine suites.
6. README is ~560 lines mixing user, operator and API docs — split into `docs/`.
7. `.claude/launch.json` is tracked in the public repository (harmless, but tooling config).
8. Local checkout is on `v3-product-experience` (backup with the old trailers); new work should start from `v3-release`.

---

## 7. Deployment readiness ($0)
Still required before any real users:
1. Fix M1/M2 (CSP origins), self-host fonts — small, independent of E2EE.
2. Decide: deploy v3 (plaintext) now for your own use, or wait for E2EE. Recommendation: **don't onboard other
   users before E2EE**; a personal deployment now is fine and gives real-environment testing.
3. Manual provider steps in `docs/deployment.md` (Supabase project, Data API off, migrations, bucket, Vercel).

E2EE stays within $0: all crypto runs in the browser (no server cost), Web Crypto is free, the only new
dependency is a small MIT WebAssembly library; ciphertext stored as `bytea` adds ~28 bytes per field.
New deployment needs: `'wasm-unsafe-eval'` and `blob:` in CSP, bucket MIME allowlist adds
`application/octet-stream`.

---

## 8. Migration strategy (existing accounts)
1. **Additive schema first**: new nullable ciphertext columns (`titleCt`, `bodyCt`, `previewCt`, `dek`,
   `nameCt`, `nameBlind`, `metaCt`…), a `UserKey` table (salt, KDF params, wrapped AMK ×2, format version), and
   an `encVersion` per row (0 = plaintext, 1 = E2EE). Nothing dropped.
2. **Opt-in, per account, in the browser**: "Turn on encryption" → choose/confirm password → recovery key shown
   and confirmed → client generates keys.
3. **Resumable batches**: the client downloads plaintext rows, encrypts, uploads ciphertext; the server stores
   it beside the plaintext. The client then **reads back and decrypts** each row and only then asks the server
   to clear that row's plaintext (`encVersion = 1`). Attachments are re-uploaded as new encrypted objects;
   old objects are deleted only after verification. An interruption leaves a mixed, still-working account.
4. **Safety net**: before starting, the app offers a plaintext export download.
5. When every row is encrypted, the account is marked E2EE-complete and the server refuses plaintext writes.
6. **Final, destructive step** (separate approval): a later migration drops the plaintext columns once no
   account uses them. Honest caveat: deleted plaintext can persist in PostgreSQL pages/WAL until overwritten,
   and in any backups taken before migration.
7. New accounts are E2EE from registration as soon as phase E3 ships.

---

## 9. Testing strategy
- **Cryptographic unit tests** (`node:test`, Node's own Web Crypto — no new dependency): RFC 9106 Argon2id
  vectors, AES-GCM round trips, tamper tests (flip a bit in IV, ciphertext, tag, AAD → must fail), wrong-key
  and wrong-record AAD failures, nonce uniqueness over 100k encryptions, payload version handling, chunked
  stream reorder/truncation/extension failures.
- **Integration (backend suites)**: the server never receives fields named `password`/keys for E2EE accounts;
  it accepts only well-formed ciphertext; no plaintext appears in DB rows, logs or exports for E2EE accounts
  (scan the database after each test).
- **Recovery**: password change keeps data; reset + recovery key keeps data; reset without key → data
  inaccessible, explicit "start over" only.
- **Migration**: interrupted at every step and resumed; read-back verification; plaintext cleared only after
  verification; attachments double-stored until verified.
- **Concurrency**: two devices editing the same note (revision conflicts still detected); simultaneous
  password change on two devices (one wins atomically).
- **Browser journeys** (scripted, Chromium + Firefox + WebKit where possible): register → recovery key →
  write → reload/unlock → second device → reset → recover; plus phone width and keyboard-only.
- **Security**: CSP violation checks, Trusted Types enforcement, no keys/plaintext in `localStorage`,
  `sessionStorage`, IndexedDB (except the opt-in non-extractable key), or console.
- Keep all 726 existing checks passing; adapt only where E2EE changes behaviour, with each adaptation reviewed.

---

## 10. Phased implementation plan

Each phase is independently testable and committed separately (your identity, no trailers), with no push
or deploy unless approved.

| Phase | Scope | Likely files | Dependencies / risks | Tests & acceptance | Rollback |
| --- | --- | --- | --- | --- | --- |
| **P0 Hardening** (no E2EE yet) | CSP origins (M1/M2), self-hosted fonts, Trusted Types in report-only, encrypt-or-drop session drafts, `npm run test:all`, frontend `node:test` harness, ESLint config, switch work to `v3-release` | `vercel.json`, `app.js`, `index.html`, `useAutoSave.js`, `package.json`s | Low; remote images in existing notes stop loading (need click-to-load) | All 726 + new CSP/font/draft tests | Revert commit |
| **P1 Crypto core** | `frontend/src/crypto/`: envelope format, AES-GCM, AES-KW, HKDF, Argon2id (hash-wasm, **needs your approval to install**), chunked stream format | new folder only | No app behaviour change | Vectors, tamper, fuzz; 100% branch coverage of crypto module | Delete module |
| **P2 Keys & auth** | `UserKey` table (additive), pre-login salt, `authSecret` login, legacy upgrade path, recovery key UX, unlock screen, lock/auto-lock, password change/reset flows | `schema.prisma` (+migration), `authController`, `accountController`, `AuthPage`, `SettingsPage`, new `KeyContext` | **Highest risk**: login protocol change. Legacy accounts must still log in | Full auth suites + new key tests; reset-without-key UX | Feature flag per account; legacy login path kept |
| **P3 Encrypted notes** | Ciphertext columns, `encVersion`, client encrypt/decrypt, previews, client search/sort, encrypted versions, encrypted drafts | `schema.prisma`, notes/versions controllers, `noteService`, editor hooks, list pages | Search/sort move client-side (performance at thousands of notes) | No plaintext stored for E2EE rows; conflicts; version restore | `encVersion` 0 path untouched |
| **P4 Folders & tags** | Encrypted names + blind index | folders/tags controllers, sidebar | Unique-name semantics change | Duplicate detection via blind index | Same |
| **P5 Attachments** | Chunked encrypted uploads/downloads, blob-URL images, bucket MIME change | attachments controller, storage driver, editor image node, `storage-setup.mjs` | Image rendering path changes | Tamper/truncation; isolation; quotas | Old format still readable |
| **P6 Export/import/backup** | Browser export (plaintext ZIP + encrypted backup), import | new frontend modules; remove server export later | Memory for large accounts | Round-trip export → import | Server export kept until replaced |
| **P7 Migration** | Opt-in migration of existing accounts with read-back verification | migration UI + endpoints | Data loss if wrong → verification gates | Interrupt/resume tests | Plaintext kept until verified |
| **P8 Cleanup** (separate approval) | Drop plaintext columns, server search, server export | migration (destructive) | Irreversible | Pre-flight checks that no plaintext rows remain | Backup before |
| **P9 Deploy** | First $0 deployment with E2EE | provider dashboards | — | `docs/deployment.md` checklist + E2EE journeys | Vercel instant rollback |

Product improvements 3, 4, 7, 11, 12 fit after P6; 9 and 10 after deployment.

---

## 11. Final recommendation

**First: P0 hardening, then P1 crypto core.** P0 fixes the verified CSP and font issues that E2EE depends
on and gives the project the test harness that crypto code needs; it changes no data. P1 then builds and
proves the cryptographic layer in isolation, before any login or schema change, so the risky P2 starts on
tested primitives.

Decision gate summary:
- **Fix before E2EE**: CSP `connect-src`/`img-src` (M1, M2), plaintext drafts, self-hosted fonts, frontend test harness.
- **Redesign for E2EE**: login (pre-login salt + `authSecret`), password change/reset (recovery key),
  search, sorting by title, previews, version dedupe, folder/tag uniqueness, attachment upload checks and
  rendering, export, drafts.
- **Optional**: import, encrypted backups, usage meter, trash retention, click-to-load images, backlinks.
- **Postpone**: offline mode, sharing/collaboration, Prisma 7 upgrade (until after E2EE), README split.
- **Realistic order**: P0 → P1 → P2 → P3 → P4 → P5 → P6 → P7 → (deploy) → P8 later.
- **$0 remains feasible**: yes. E2EE moves work to the browser; Vercel Hobby, Supabase Free and optional
  Mailjet Free are unaffected except for the CSP and bucket-MIME settings above. The one new dependency
  (hash-wasm, MIT) needs your approval.

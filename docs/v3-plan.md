# NoteSpace 3.0: audit and phased plan

Written November 2026, at the start of the v3 work (branch `v3-product-experience`, checkpoint `beadb51`).

## Phase 1 findings

**What exists and is reused.** React/Vite SPA with a token-based design system (`index.css`, `components/ui`), Tiptap editor, Express API on Prisma/PostgreSQL, JWT sessions in httpOnly cookies with revocation (`jti`) and a per-user `tokenVersion`, rate limits shared through the `RateLimit` table, storage behind one interface (local disk or private Supabase bucket, signed uploads and downloads), Vercel entry point `api/index.js`, six backend suites (458 checks).

**Security implications of the v3 features.**

- MFA must not issue the normal session cookie before the second factor. Plan: password success returns a short-lived, single-purpose *login challenge* token (separate signing key, as with upload tokens), stored server-side so it can be consumed exactly once.
- OTPs are stored hashed (HMAC with a server key), compared in constant time, expire in 10 minutes, allow 5 attempts, and resends have a cooldown. All counters use the shared `RateLimit` store, so they hold across serverless instances.
- Email verification and recovery must not reveal whether an address has an account (same response either way).
- Sensitive security changes (enable/disable MFA, change phone, connect storage) need recent reauthentication: password or OTP within the last 10 minutes.
- OAuth tokens for Google/Microsoft are encrypted at rest (AES-256-GCM with a key from `TOKEN_ENCRYPTION_KEY`), never sent to the browser, deleted on disconnect and on account deletion.

**Database changes (all additive).** `User`: `emailVerifiedAt`, `phone`, `phoneVerifiedAt`, `mfaEnabled`, `mfaMethod`. New tables: `OtpChallenge` (purpose, hashed code, expiry, attempts, consumed), `SecurityEvent` (type, time, coarse IP hash), `ConnectedAccount` (provider, account email, encrypted refresh token, scopes, status).

## Provider research (official pages, November 2026)

| Need | Free option | Limits and catch |
| --- | --- | --- |
| Email OTP | Mailjet free | 6,000/month, 200/day, no card. Sending from a personal address (e.g. Gmail) is likely to land in spam because of DMARC. |
| Email OTP | Resend free | 3,000/month, 100/day, **requires a verified domain you own**, which conflicts with the no-purchase rule. |
| Email OTP | Mailgun free | 100/day, custom sending domain. |
| Email OTP | Gmail SMTP with an app password | Works for low volume; Google's limits for free accounts weren't confirmed; ties the service to a personal mailbox. Needs an SMTP library (nodemailer) or a hand-written SMTP client. |
| SMS OTP | **None sustainable** | Twilio is trial-only plus per-message fees and US 10DLC registration. Firebase phone auth needs the paid Blaze plan. Textbelt's free key is 1 text per day shared by everyone. AWS SNS lists no free SMS. |
| Google Drive | Drive API, `drive.file` scope | Non-sensitive scope, so no Google verification is required. Drive API Standard Tier "never produces charges". Picker needs an API key and Cloud project. **A production app needs a homepage on a domain you have verified; `*.vercel.app` can't be verified**, so without a domain the app stays in *Testing*: at most 100 listed test users, and authorizations expire after 7 days. |
| OneDrive | Microsoft Graph, `Files.ReadWrite.AppFolder` or `Files.Read` + `offline_access` | Delegated, no admin consent, personal accounts supported. App registration needs an Entra tenant (free Azure account). Work/school users may be blocked from consenting unless the app is publisher-verified, which needs a work account and a Partner Program ID. Refresh tokens last 90 days, rolling. |

**Conclusions for $0:**

1. Email MFA is feasible on free tiers. With no domain, the most practical is Mailjet with a verified single sender address, accepting deliverability risk; with a domain, Resend.
2. Phone MFA is blocked: a provider interface and the UI will be built, disabled, and labelled as unavailable. Nothing will pretend an SMS was sent.
3. Google Drive can work for the owner and up to 100 listed testers, with reconnection every 7 days, unless a domain is bought. OneDrive works for personal Microsoft accounts.

## Phases

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Audit, research, plan | Done |
| 2 | Landing page, legal pages | Done (this branch) |
| 3 | Authenticated UI pass: dashboard, lists, editor, history, settings, auth screens, states | Next |
| 4 | Email verification, email MFA, security settings, recovery, events; phone MFA interface (disabled) | Needs a decision on the email provider |
| 5 | Connected storage: OAuth (state + PKCE), encrypted tokens, Drive picker import, export to Drive/OneDrive app folder | Needs Google/Microsoft app registrations by you |
| 6 | Security hardening review | After 4-5 |
| 7 | Tests: new suites per feature, mock OAuth and email providers, all existing suites | Continuous |
| 8 | Docs and final report | Last |

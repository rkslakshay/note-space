// Shared demo accounts that visitors can try before signing up. Their sign-in details are public (shown
// on the login page) and must be treated as permanently compromised, so the accounts are recognised by
// email on the server and kept away from anything that could lock other visitors out (password,
// profile, two-step sign-in, other visitors' sessions, account deletion) or exhaust a free tier
// (notes, sizes, history, uploads). services/demoReset.js puts them back to their sample content; the
// daily maintenance job does that automatically while demo accounts are on.
import { config } from '../config.js';
import { HttpError } from './httpError.js';

export const DEMO_PASSWORD = 'try-notespace-demo';

export const DEMO_ACCOUNTS = [
  { email: 'maya@demo.notespace.test', name: 'Maya (demo)', role: 'Student', description: 'Lecture notes, a study plan and a reading list.' },
  { email: 'leo@demo.notespace.test', name: 'Leo (demo)', role: 'Writer', description: 'Story drafts, ideas and research snippets.' },
  { email: 'sam@demo.notespace.test', name: 'Sam (demo)', role: 'Team lead', description: 'Project plans, meeting notes and checklists.' },
];

// Per demo account. Normal accounts keep the server-wide limits.
export const DEMO_LIMITS = {
  notes: 100, // including archived and trashed notes
  folders: 30,
  tags: 50,
  contentChars: 100_000, // per note (normal accounts: 2,000,000)
  versionsPerNote: 10, // normal accounts: VERSION_RETENTION (50)
  uploadBytes: 20 * 1024 * 1024, // all attachments together (normal accounts: UPLOAD_QUOTA_MB)
  sessionHours: 4, // normal accounts: 7 days
};
export const DEMO_UPLOAD_QUOTA_BYTES = DEMO_LIMITS.uploadBytes;

const EMAILS = new Set(DEMO_ACCOUNTS.map((a) => a.email));
export const DEMO_EMAILS = [...EMAILS];
export const isDemoEmail = (email) => EMAILS.has(String(email || '').trim().toLowerCase());
export const demoEnabled = () => config.demoAccounts;

export const DEMO_BLOCKED = 'This is a shared demo account, so this setting can’t be changed. Create a free account of your own to use it.';

// Route guard for actions demo visitors must not take (requireAuth sets req.isDemo from the account's
// email in the database, never from anything the request says).
export function blockDemo(req, _res, next) {
  next(req.isDemo ? new HttpError(403, DEMO_BLOCKED) : undefined);
}

const limitReached = (what) => new HttpError(403, `Demo accounts can hold up to ${what}. Create a free account of your own for more.`);

// Size and count limits for demo accounts, checked before the normal handlers. `count` reads the
// current total for this account.
export function demoCountLimit(max, label, count) {
  return async (req, _res, next) => {
    if (req.isDemo && (await count(req.userId)) >= max) return next(limitReached(`${max} ${label}`));
    next();
  };
}

// Text edits on a shared account must say which revision they are based on, so one visitor's save can
// never silently replace another's (the app always sends it; this covers direct API calls).
export function demoNoteRules(req, _res, next) {
  if (!req.isDemo) return next();
  const { content, title, baseRevision } = req.body ?? {};
  if (typeof content === 'string' && content.length > DEMO_LIMITS.contentChars) {
    return next(new HttpError(413, `Notes in demo accounts can be up to ${DEMO_LIMITS.contentChars.toLocaleString('en')} characters.`));
  }
  if (req.method === 'PATCH' && (content !== undefined || title !== undefined) && baseRevision === undefined) {
    return next(new HttpError(409, 'This note was changed elsewhere. Reload to get the latest version.'));
  }
  next();
}

export const versionRetentionFor = (req) => (req.isDemo ? DEMO_LIMITS.versionsPerNote : config.versionRetention);
export const sessionLifetimeFor = (email) => (isDemoEmail(email) ? `${DEMO_LIMITS.sessionHours}h` : config.jwtExpiresIn);

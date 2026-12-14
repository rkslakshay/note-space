import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fail = (message) => {
  console.error(`Configuration error: ${message}`);
  process.exit(1);
};

const env = process.env;
const isProd = env.NODE_ENV === 'production';
// Vercel sets VERCEL=1 in its functions: no permanent process and no persistent disk.
const isServerless = !!env.VERCEL;

for (const key of ['DATABASE_URL', 'JWT_SECRET']) {
  if (!env[key]) fail(`missing required environment variable ${key}`);
}
if (env.JWT_SECRET.length < 32 || env.JWT_SECRET.startsWith('change-me')) {
  fail('JWT_SECRET must be a random string of at least 32 characters.');
}

const num = (key, fallback, { min = 0 } = {}) => {
  if (env[key] == null || env[key] === '') return fallback;
  const n = Number(env[key]);
  if (!Number.isFinite(n) || n < min) fail(`${key} must be a number >= ${min}`);
  return n;
};

// CLIENT_ORIGIN is compared exactly against the browser's Origin header (CORS + CSRF check),
// so normalise it to scheme://host[:port] with no path or trailing slash.
let clientOrigin;
try {
  clientOrigin = new URL(env.CLIENT_ORIGIN || 'http://localhost:5173').origin;
} catch {
  fail(`CLIENT_ORIGIN "${env.CLIENT_ORIGIN}" is not a valid URL (example: https://notes.example.com)`);
}
if (isProd && !env.CLIENT_ORIGIN) fail('CLIENT_ORIGIN must be set in production (the public URL of the app).');
if (isProd && !clientOrigin.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(clientOrigin)) {
  fail('CLIENT_ORIGIN must use https in production (secure cookies are not sent over plain http).');
}

// Attachment storage: "local" (this server's disk) or "supabase" (a private Supabase Storage bucket).
const storageDriver = env.STORAGE_DRIVER || 'local';
if (!['local', 'supabase'].includes(storageDriver)) fail('STORAGE_DRIVER must be "local" or "supabase".');
const supabaseKey = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
let supabaseUrl = null;
if (storageDriver === 'supabase') {
  if (!env.SUPABASE_URL || !supabaseKey) fail('STORAGE_DRIVER=supabase needs SUPABASE_URL and SUPABASE_SECRET_KEY.');
  try {
    supabaseUrl = new URL(env.SUPABASE_URL).origin;
  } catch {
    fail(`SUPABASE_URL "${env.SUPABASE_URL}" is not a valid URL (example: https://abcd1234.supabase.co)`);
  }
  if (isProd && !supabaseUrl.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(supabaseUrl)) {
    fail('SUPABASE_URL must use https in production.');
  }
}
if (isServerless && storageDriver !== 'supabase') {
  fail('On Vercel, files written to disk are lost: set STORAGE_DRIVER=supabase (see README, "Free deployment").');
}

// Rate limits and export locks: "memory" (one process) or "database" (shared by every instance).
const rateLimitStore = env.RATE_LIMIT_STORE || (isProd || isServerless ? 'database' : 'memory');
if (!['memory', 'database'].includes(rateLimitStore)) fail('RATE_LIMIT_STORE must be "memory" or "database".');
if (isServerless && rateLimitStore !== 'database') {
  fail('On Vercel, in-memory rate limits are per instance and would not hold: RATE_LIMIT_STORE must be "database".');
}
if (env.CRON_SECRET && env.CRON_SECRET.length < 16) fail('CRON_SECRET must be at least 16 characters.');

// Email (two-step sign-in codes, password reset links): "mailjet" sends for real; "console" (development only)
// prints messages to the server log; "outbox" (tests only) writes them to MAIL_OUTBOX_DIR; "none"
// turns email features off. Production never prints or files codes.
const mailDriver = env.MAIL_DRIVER || (isProd ? 'none' : 'console');
if (!['mailjet', 'console', 'outbox', 'none'].includes(mailDriver)) fail('MAIL_DRIVER must be "mailjet", "console", "outbox" or "none".');
if (isProd && (mailDriver === 'console' || mailDriver === 'outbox')) fail(`MAIL_DRIVER=${mailDriver} would expose sign-in codes and reset links; it is for development and tests only.`);
if (mailDriver === 'mailjet') {
  for (const key of ['MAILJET_API_KEY', 'MAILJET_API_SECRET', 'MAIL_FROM_EMAIL']) if (!env[key]) fail(`MAIL_DRIVER=mailjet needs ${key}.`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.MAIL_FROM_EMAIL)) fail('MAIL_FROM_EMAIL must be an email address (a sender validated in Mailjet).');
}
if (mailDriver === 'outbox' && !env.MAIL_OUTBOX_DIR) fail('MAIL_DRIVER=outbox needs MAIL_OUTBOX_DIR.');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resolveDir = (value, fallback) => (value ? path.resolve(root, value) : fallback);

export const config = {
  isProd,
  isServerless,
  port: num('PORT', 4000, { min: 1 }),
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: '7d',
  clientOrigin,
  // Number of reverse proxies in front of the API (needed for correct client IPs in rate limiting).
  trustProxy: num('TRUST_PROXY', 0),
  authRateLimit: num('AUTH_RATE_LIMIT', 20, { min: 1 }), // attempts per IP per 15 minutes
  loginAccountLimit: num('LOGIN_ACCOUNT_LIMIT', 10, { min: 1 }), // login attempts per email per 15 minutes
  exportRateLimit: num('EXPORT_RATE_LIMIT', 10, { min: 1 }), // data exports per user per hour
  exportMaxBytes: num('EXPORT_MAX_MB', 3072, { min: 1 }) * 1024 * 1024, // largest export served (estimated)
  rateLimitStore,
  mail: {
    driver: mailDriver,
    mailjetKey: env.MAILJET_API_KEY,
    mailjetSecret: env.MAILJET_API_SECRET,
    mailjetUrl: (env.MAILJET_API_URL || 'https://api.mailjet.com').replace(/\/$/, ''),
    fromEmail: env.MAIL_FROM_EMAIL,
    fromName: env.MAIL_FROM_NAME || 'NoteSpace',
    outboxDir: env.MAIL_OUTBOX_DIR,
  },
  cronSecret: env.CRON_SECRET || null,
  // Shared demo accounts shown on the login page (see lib/demo.js). On by default in development;
  // in production only with DEMO_ACCOUNTS=true (then run `npm run demo:seed`).
  demoAccounts: env.DEMO_ACCOUNTS ? env.DEMO_ACCOUNTS === 'true' : !isProd,
  storage: {
    driver: storageDriver,
    url: supabaseUrl,
    secretKey: supabaseKey,
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || null,
    bucket: env.SUPABASE_BUCKET || 'attachments',
    signedUrlSeconds: 600,
  },
  // Optional cap on all attachments together, to stay inside a storage plan (0 = no cap).
  storageLimitBytes: num('STORAGE_TOTAL_LIMIT_MB', 0) * 1024 * 1024,
  uploadDir: resolveDir(env.UPLOAD_DIR, path.join(root, 'uploads')),
  maxUploadBytes: 10 * 1024 * 1024,
  uploadQuotaBytes: num('UPLOAD_QUOTA_MB', 500) * 1024 * 1024,
  // Version history: keep the newest N versions per note, and while a note is being edited
  // continuously take at most one automatic snapshot per interval (0 = snapshot every change).
  versionRetention: num('VERSION_RETENTION', 50, { min: 1 }),
  versionIntervalMs: num('VERSION_INTERVAL_MINUTES', 10) * 60 * 1000,
  // Built frontend served by the API in production (same origin, so cookies and /api just work).
  // On Vercel the CDN serves the frontend, so the API never does.
  frontendDist: isServerless || env.SERVE_FRONTEND === 'false' ? null : resolveDir(env.FRONTEND_DIST, path.join(root, '..', 'frontend', 'dist')),
};

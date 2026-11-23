import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fail = (message) => {
  console.error(`Configuration error: ${message}`);
  process.exit(1);
};

const env = process.env;
const isProd = env.NODE_ENV === 'production';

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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resolveDir = (value, fallback) => (value ? path.resolve(root, value) : fallback);

export const config = {
  isProd,
  port: num('PORT', 4000, { min: 1 }),
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: '7d',
  clientOrigin,
  // Number of reverse proxies in front of the API (needed for correct client IPs in rate limiting).
  trustProxy: num('TRUST_PROXY', 0),
  authRateLimit: num('AUTH_RATE_LIMIT', 20, { min: 1 }), // attempts per IP per 15 minutes
  loginAccountLimit: num('LOGIN_ACCOUNT_LIMIT', 10, { min: 1 }), // login attempts per email per 15 minutes
  exportRateLimit: num('EXPORT_RATE_LIMIT', 10, { min: 1 }), // data exports per user per hour
  uploadDir: resolveDir(env.UPLOAD_DIR, path.join(root, 'uploads')),
  maxUploadBytes: 10 * 1024 * 1024,
  uploadQuotaBytes: num('UPLOAD_QUOTA_MB', 500) * 1024 * 1024,
  // Version history: keep the newest N versions per note, and while a note is being edited
  // continuously take at most one automatic snapshot per interval (0 = snapshot every change).
  versionRetention: num('VERSION_RETENTION', 50, { min: 1 }),
  versionIntervalMs: num('VERSION_INTERVAL_MINUTES', 10) * 60 * 1000,
  // Built frontend served by the API in production (same origin, so cookies and /api just work).
  frontendDist: env.SERVE_FRONTEND === 'false' ? null : resolveDir(env.FRONTEND_DIST, path.join(root, '..', 'frontend', 'dist')),
};

import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import routes from './routes/index.js';
import { HttpError } from './lib/httpError.js';
import { prisma } from './lib/prisma.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { storage } from './storage/index.js';

export const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (config.isProd && config.clientOrigin.startsWith('https://')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Production access log: one JSON line per API request. The path carries only ids (query strings can
// hold search terms and are left out); no bodies, cookies or user data are logged.
if (config.isProd) {
  app.use('/api', (req, res, next) => {
    const start = Date.now();
    res.on('close', () => {
      console.log(JSON.stringify({
        time: new Date().toISOString(), method: req.method, path: req.baseUrl + req.path, status: res.statusCode,
        ms: Date.now() - start, ...(res.writableFinished ? {} : { aborted: true }),
      }));
    });
    next();
  });
  // Behind a proxy without TRUST_PROXY every client shares the proxy's IP, and with it one rate limit.
  let warned = config.trustProxy > 0;
  app.use((req, _res, next) => {
    if (!warned && req.headers['x-forwarded-for']) {
      warned = true;
      console.warn('X-Forwarded-For seen but TRUST_PROXY=0: all clients share one rate limit. Set TRUST_PROXY (see README).');
    }
    next();
  });
}

// CSRF defence in depth (on top of SameSite=Lax cookies): browsers always send Origin on
// cross-origin state-changing requests, so reject any that don't come from the app itself.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
app.use((req, _res, next) => {
  const origin = req.headers.origin;
  if (!SAFE_METHODS.has(req.method) && origin && origin !== config.clientOrigin) {
    return next(new HttpError(403, 'Cross-origin request blocked'));
  }
  next();
});

app.use(cors({ origin: config.clientOrigin, credentials: true }));
app.use(express.json({ limit: '3mb' }));
app.use(cookieParser());

// Health check for load balancers / uptime monitors; also verifies the database connection.
// Row Level Security is on for every table (no policies) so Supabase's Data API can't reach them;
// the app's own database role must therefore own the tables or bypass RLS, or every query would
// quietly see no rows. Checked once per process; a wrong role is reported, never silently served.
let roleChecked = false;
async function databaseRoleProblem() {
  if (roleChecked) return null;
  const [row] = await prisma.$queryRaw`
    SELECT (r.rolsuper OR r.rolbypassrls OR pg_get_userbyid(c.relowner) = current_user) AS ok
    FROM pg_roles r, pg_class c
    WHERE r.rolname = current_user AND c.relname = 'User' AND c.relnamespace = 'public'::regnamespace`;
  if (!row) return 'NoteSpace tables not found: run the migrations';
  if (!row.ok) return 'the database user neither owns the tables nor bypasses Row Level Security';
  roleChecked = true;
  return null;
}

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return res.status(503).json({ ok: false, error: 'Database unavailable' });
  }
  const problem = await databaseRoleProblem().catch((err) => err.message);
  if (problem) {
    console.error(`Health check: ${problem}`);
    return res.status(503).json({ ok: false, error: 'Database not set up for NoteSpace' });
  }
  res.json({ ok: true });
});
app.use('/api', routes);

// Serve the built frontend (same origin as the API) when frontend/dist exists.
const indexHtml = config.frontendDist && path.join(config.frontendDist, 'index.html');
if (indexHtml && fs.existsSync(indexHtml)) {
  // Same policy as vercel.json, with the exact storage origin when there is one.
  const csp = [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
    // Remote images in notes are never loaded (shown as a placeholder); attachments may redirect to storage.
    `img-src 'self' data: blob:${storage.publicOrigin ? ` ${storage.publicOrigin}` : ''}`,
    // Browsers upload attachments straight to the storage service when there is one.
    `connect-src 'self'${storage.publicOrigin ? ` ${storage.publicOrigin}` : ''}`,
    "media-src 'none'", "worker-src 'none'", "frame-src 'none'", "object-src 'none'", "manifest-src 'self'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api')) res.setHeader('Content-Security-Policy', csp);
    next();
  });
  // Hashed build assets never change, so they can be cached forever; index.html must always revalidate.
  app.use('/assets', express.static(path.join(config.frontendDist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(config.frontendDist, { index: false, maxAge: '1h' }));
  app.use((req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml); // client-side routes (/notes/:id, /trash, ...)
  });
}
app.use(notFoundHandler);
app.use(errorHandler);

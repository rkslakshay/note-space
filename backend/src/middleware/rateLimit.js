import { config } from '../config.js';
import { HttpError } from '../lib/httpError.js';

// Minimal in-memory limiter for auth endpoints (per IP, per limiter instance).
export function rateLimit({ windowMs = 15 * 60 * 1000, max = config.authRateLimit } = {}) {
  const hits = new Map();

  // Drop expired entries so the map can't grow without bound.
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.reset < now) hits.delete(key);
  }, 60 * 1000).unref();

  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.reset - now) / 1000));
      return next(new HttpError(429, 'Too many attempts. Please try again later.'));
    }
    next();
  };
}

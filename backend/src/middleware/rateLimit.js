import { config } from '../config.js';
import { HttpError } from '../lib/httpError.js';

// Limits attempts per key until one succeeds. take() counts an attempt before the work is done, so
// a burst of parallel guesses can't all get through; clear() forgets the key after a success.
export function attemptLimiter({ windowMs = 15 * 60 * 1000, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.reset < now) hits.delete(key);
  }, 60 * 1000).unref();

  return {
    // Seconds until the key may try again, or 0 if this attempt may go ahead.
    take(key) {
      const now = Date.now();
      const entry = hits.get(key);
      if (!entry || entry.reset < now) {
        hits.set(key, { count: 1, reset: now + windowMs });
        return 0;
      }
      if (entry.count >= max) return Math.ceil((entry.reset - now) / 1000);
      entry.count += 1;
      return 0;
    },
    clear(key) {
      hits.delete(key);
    },
  };
}

// Minimal in-memory limiter (per limiter instance). Counts per IP unless `key` says otherwise.
export function rateLimit({ windowMs = 15 * 60 * 1000, max = config.authRateLimit, key: keyOf = (req) => req.ip, message = 'Too many attempts. Please try again later.' } = {}) {
  const hits = new Map();

  // Drop expired entries so the map can't grow without bound.
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.reset < now) hits.delete(key);
  }, 60 * 1000).unref();

  const limiter = (req, res, next) => {
    const key = keyOf(req);
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.reset - now) / 1000));
      return next(new HttpError(429, message));
    }
    next();
  };
  // Would the next request be refused? (Does not count as an attempt.)
  limiter.isExhausted = (req) => {
    const entry = hits.get(keyOf(req));
    return !!entry && entry.reset >= Date.now() && entry.count >= max;
  };
  return limiter;
}

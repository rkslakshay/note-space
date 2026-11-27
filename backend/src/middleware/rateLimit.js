import { config } from '../config.js';
import { HttpError } from '../lib/httpError.js';
import { limitKey, limitStore, secondsUntil } from '../lib/limitStore.js';

// Limits attempts per key until one succeeds. take() counts an attempt before the work is done, so
// a burst of parallel guesses can't all get through; clear() forgets the key after a success.
// `name` keeps each limiter's counters apart in the shared store.
export function attemptLimiter({ name, windowMs = 15 * 60 * 1000, max }) {
  return {
    // Seconds until the key may try again, or 0 if this attempt may go ahead.
    async take(key) {
      const { count, resetAt } = await limitStore.hit(limitKey(name, key), windowMs);
      return count > max ? secondsUntil(resetAt) : 0;
    },
    clear: (key) => limitStore.clear(limitKey(name, key)),
  };
}

// Fixed-window request limiter. Counts per IP unless `key` says otherwise.
export function rateLimit({
  name, windowMs = 15 * 60 * 1000, max = config.authRateLimit, key: keyOf = (req) => req.ip,
  message = 'Too many attempts. Please try again later.',
}) {
  const limiter = async (req, res, next) => {
    const { count, resetAt } = await limitStore.hit(limitKey(name, keyOf(req)), windowMs);
    if (count > max) {
      res.setHeader('Retry-After', secondsUntil(resetAt));
      throw new HttpError(429, message);
    }
    next();
  };
  // Would the next request be refused? (Does not count as an attempt.)
  limiter.isExhausted = async (req) => {
    const entry = await limitStore.peek(limitKey(name, keyOf(req)));
    return !!entry && entry.count >= max;
  };
  return limiter;
}

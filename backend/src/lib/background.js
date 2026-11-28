import { config } from '../config.js';

/**
 * Work that may outlive the response (an email still sending after a fixed-time reply, a log entry
 * written without delaying the answer).
 *
 * - A long-running server simply keeps going after it responds.
 * - On Vercel, a function may be frozen or stopped once it has responded, so an unawaited promise is
 *   not guaranteed to finish. Vercel's supported mechanism is waitUntil(), which "extends the lifetime
 *   of the request handler for the lifetime of the given Promise" (same timeout as the function). The
 *   @vercel/functions package implements it by reading the request context Vercel installs at
 *   globalThis[Symbol.for('@vercel/request-context')] and calling its waitUntil(); this does exactly
 *   the same without the extra dependency (checked against @vercel/functions 3.11.3).
 * - If that context is missing on Vercel, nothing would keep the work alive, so `background()` returns
 *   the work itself and the caller awaits it before responding: slower, but never lost.
 */
const VERCEL_CONTEXT = Symbol.for('@vercel/request-context');
let warned = false;

function registerWaitUntil(promise) {
  try {
    const context = globalThis[VERCEL_CONTEXT]?.get?.();
    if (typeof context?.waitUntil !== 'function') return false;
    context.waitUntil(promise);
    return true;
  } catch {
    return false;
  }
}

/**
 * Starts `promise` as background work. Returns a promise the caller must await before responding:
 * already resolved when the work is safe to leave running, or the work itself when it isn't.
 * The work's own errors must be handled by the caller (the returned promise never rejects).
 */
export function background(promise) {
  const settled = Promise.resolve(promise).then(() => {}, () => {});
  if (registerWaitUntil(settled) || !config.isServerless) return Promise.resolve();
  if (!warned) {
    warned = true;
    console.warn('No Vercel request context: background work will finish before each response instead.');
  }
  return settled;
}

export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

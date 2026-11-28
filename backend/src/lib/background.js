// Work that may outlive the response (for example an email sent after a fixed-time reply).
// A long-running server simply keeps going. On Vercel, a function can be frozen once it has
// responded unless the work is registered with the request context's waitUntil, which is what the
// @vercel/functions package's waitUntil() calls; this does the same without the dependency.
const VERCEL_CONTEXT = Symbol.for('@vercel/request-context');

export function keepAlive(promise) {
  try {
    globalThis[VERCEL_CONTEXT]?.get?.()?.waitUntil?.(promise);
  } catch {
    // No request context (not on Vercel): nothing to register.
  }
  return promise;
}

export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Build-time helper (Node): the Content-Security-Policy <meta> tag that limits the page to the one
// Supabase project in SUPABASE_URL. See vite.config.js for how it combines with vercel.json's header.

const SUPABASE_HOST = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.supabase\.co$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)$/;

/**
 * Returns the exact origin for a Supabase project URL, or throws. Accepted: `https://<ref>.supabase.co`
 * with an optional trailing slash; `http://localhost[:port]` / `http://127.0.0.1[:port]` only when
 * `allowLocal` (local stand-ins, never on Vercel). Everything else is refused rather than trimmed:
 * credentials, paths, query strings, fragments, other schemes, other hosts, ports on supabase.co.
 */
export function storageOrigin(raw, { allowLocal = false } = {}) {
  if (typeof raw !== 'string' || raw.trim() !== raw || !raw) throw new Error('SUPABASE_URL is empty or has surrounding spaces');
  let url;
  try { url = new URL(raw); } catch { throw new Error('SUPABASE_URL is not a valid URL'); }
  if (url.username || url.password) throw new Error('SUPABASE_URL must not contain credentials');
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash || raw.includes('?') || raw.includes('#')) {
    throw new Error('SUPABASE_URL must be just the project URL (no path, query or fragment)');
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:' && SUPABASE_HOST.test(host) && !url.port) return `https://${host}`;
  if (allowLocal && url.protocol === 'http:' && LOCAL_HOST.test(host)) return url.origin;
  throw new Error('SUPABASE_URL must be https://<project-ref>.supabase.co');
}

/** The policy text for the <meta> tag: exactly the storage origin for fetches and images. */
export const storageMetaPolicy = (origin) => `connect-src 'self' ${origin}; img-src 'self' data: blob: ${origin}`;

/**
 * Vite plugin. Production builds on Vercel must have SUPABASE_URL; elsewhere (local builds, the
 * standalone server, whose own header already names the exact origin) the tag is omitted without it.
 */
export function storageCsp({ env = process.env } = {}) {
  return {
    name: 'notespace-storage-csp',
    apply: 'build',
    transformIndexHtml() {
      const raw = env.SUPABASE_URL;
      if (!raw) {
        if (env.VERCEL) throw new Error('SUPABASE_URL must be set for the build: the page CSP names the exact storage origin.');
        return [];
      }
      const origin = storageOrigin(raw, { allowLocal: !env.VERCEL });
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: storageMetaPolicy(origin) }, injectTo: 'head-prepend' }];
    },
  };
}

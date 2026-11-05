// Production-mode checks. Run against a server started with NODE_ENV=production that serves the built
// frontend, e.g.:  NODE_ENV=production CLIENT_ORIGIN=http://localhost:4300 PORT=4300 npm start
//   API_URL=http://localhost:4300/api CLIENT_ORIGIN=http://localhost:4300 node tests/production.test.mjs
import 'dotenv/config';
import { spawnSync } from 'node:child_process';

const BASE = process.env.API_URL || 'http://localhost:4300/api';
const SITE = BASE.replace(/\/api$/, '');
const ORIGIN = process.env.CLIENT_ORIGIN;
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };

// --- Served frontend ---
let r = await fetch(`${SITE}/`);
let html = await r.text();
ok(r.status === 200 && html.includes('<div id="root">'), 'index.html served at /');
ok(/script-src 'self'/.test(r.headers.get('content-security-policy') || ''), 'CSP header on pages');
ok(r.headers.get('cache-control') === 'no-cache', 'index.html is not cached stale');
ok(!/<script>/.test(html), 'no inline scripts in index.html (CSP-compatible)');
r = await fetch(`${SITE}/notes/some-id`);
ok(r.status === 200 && (await r.text()).includes('<div id="root">'), 'client-side routes fall back to index.html');
const asset = html.match(/\/assets\/[^"]+\.js/)?.[0];
r = await fetch(SITE + asset);
ok(r.status === 200 && /immutable/.test(r.headers.get('cache-control') || ''), 'hashed assets cached as immutable');
ok((await fetch(`${SITE}/assets/missing.js`)).status === 404, 'missing asset is a 404, not index.html');
ok((await fetch(`${SITE}/theme-init.js`)).status === 200, 'public files served');
r = await fetch(`${BASE}/does-not-exist`);
ok(r.status === 401 && (r.headers.get('content-type') || '').includes('json'), 'unknown API route gets a JSON auth error, not index.html');
r = await fetch(`${BASE}/health`);
ok(r.status === 200 && (await r.json()).ok === true, 'health check reports database OK');

// --- Cookies, CORS, CSRF in production ---
r = await fetch(`${BASE}/auth/register`, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN },
  body: JSON.stringify({ name: 'Prod', email: `prod${Date.now()}@t.dev`, password: 'password123' }),
});
const cookie = r.headers.get('set-cookie') || '';
ok(r.status === 201, 'register works with the production origin');
ok(/;\s*Secure/i.test(cookie) && /HttpOnly/i.test(cookie) && /SameSite=Lax/i.test(cookie), 'session cookie is Secure + HttpOnly + SameSite=Lax');
ok(r.headers.get('access-control-allow-origin') === ORIGIN, 'CORS allows the configured origin');
r = await fetch(`${BASE}/notes`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:5173', cookie: cookie.split(';')[0] }, body: '{}' });
ok(r.status === 403, 'dev origin is rejected in production');

// --- Startup validation ---
const boot = (env) => spawnSync(process.execPath, ['-e', "import('./src/config.js').then(() => console.log('CONFIG_OK'))"], {
  env: { PATH: process.env.PATH, DATABASE_URL: 'postgresql://u:p@localhost:5432/x', JWT_SECRET: 'x'.repeat(40), ...env }, encoding: 'utf8',
});
const out = (res) => res.stdout + res.stderr;
// An empty value stops dotenv from filling it in from a local .env file.
ok(/CLIENT_ORIGIN must be set/.test(out(boot({ NODE_ENV: 'production', CLIENT_ORIGIN: '' }))), 'production requires CLIENT_ORIGIN');
ok(/must use https/.test(out(boot({ NODE_ENV: 'production', CLIENT_ORIGIN: 'http://notes.example.com' }))), 'production requires https origin');
ok(/CONFIG_OK/.test(out(boot({ NODE_ENV: 'production', CLIENT_ORIGIN: 'https://notes.example.com/' }))), 'https origin with trailing slash accepted');
ok(/at least 32/.test(out(boot({ JWT_SECRET: 'short' }))), 'short JWT_SECRET rejected');
ok(/missing required environment variable JWT_SECRET/.test(out(boot({ JWT_SECRET: '' }))), 'missing JWT_SECRET rejected');
ok(/TRUST_PROXY must be a number/.test(out(boot({ TRUST_PROXY: 'yes' }))), 'invalid TRUST_PROXY rejected');
ok(/not a valid URL/.test(out(boot({ CLIENT_ORIGIN: 'notes.example.com' }))), 'invalid CLIENT_ORIGIN rejected');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

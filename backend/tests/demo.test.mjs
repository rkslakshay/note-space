// Demo accounts (src/lib/demo.js) against a running development backend that uses this database:
//   npm run demo:seed
//   API_URL=http://localhost:4000/api npm run test:demo
// Treats the demo credentials as public: checks that a visitor can't lock others out, can't reach
// anyone else's data, can't overwrite another visitor's edit, and can't exhaust the free tier, and that
// ordinary accounts can't become or be treated as demo accounts. It finishes by resetting the demo
// accounts (which also removes what it created in them).
import 'dotenv/config';
import { DEMO_LIMITS } from '../src/lib/demo.js';
import { resetDemoAccounts } from '../src/services/demoReset.js';
import { prisma } from '../src/lib/prisma.js';

const BASE = process.env.API_URL || 'http://localhost:4000/api';
const ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };

function client() {
  const c = async (method, path, body, extraHeaders = {}) => {
    const headers = { origin: ORIGIN, ...extraHeaders };
    if (c.cookie) headers.cookie = c.cookie;
    if (body) headers['content-type'] = 'application/json';
    const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set?.startsWith('ns_token=')) { c.cookie = set.split(';')[0]; c.setCookie = set; }
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
    return { status: res.status, data };
  };
  return c;
}

// --- Discovery ---
const anon = client();
let r = await anon('GET', '/auth/features');
const demos = r.data?.features?.demoAccounts ?? [];
ok(demos.length === 3, `features lists the 3 seeded demo accounts (got ${demos.length}; run npm run demo:seed)`);
ok(demos.every((d) => d.email.endsWith('@demo.notespace.test') && d.password && d.role), 'each demo account has email, password and role');
const [demo] = demos;

// --- Sign-in, session lifetime ---
const a = client(), b = client();
r = await a('POST', '/auth/login', { email: demo.email, password: demo.password });
ok(r.status === 200 && r.data.user.isDemo === true, 'demo sign-in works and is marked isDemo');
const maxAge = Number(/Max-Age=(\d+)/i.exec(a.setCookie || '')?.[1]);
ok(maxAge > 0 && maxAge <= DEMO_LIMITS.sessionHours * 3600, `demo session cookie lasts at most ${DEMO_LIMITS.sessionHours} h (Max-Age ${maxAge})`);
r = await b('POST', '/auth/login', { email: demo.email, password: demo.password });
ok(r.status === 200, 'a second visitor can sign in to the same demo account at the same time');

// --- Nothing that could lock other visitors out ---
const blocked = [
  ['POST', '/account/password', { currentPassword: demo.password, newPassword: 'taken-over-123' }],
  ['DELETE', '/account', { password: demo.password, confirmation: 'DELETE' }],
  ['PATCH', '/account/profile', { name: 'Renamed' }],
  ['POST', '/account/security/challenge', { action: 'mfa_enable', password: demo.password }],
  ['POST', '/account/mfa/enable', { code: '123456' }],
  ['POST', '/account/mfa/disable', { code: '123456' }],
  ['POST', '/account/mfa/recovery-codes', { code: '123456' }],
  ['POST', '/account/sessions/revoke-others'],
];
for (const [method, path, body] of blocked) {
  r = await a(method, path, body);
  ok(r.status === 403, `${method} ${path} is refused for a demo account (got ${r.status})`);
}
// Ending another visitor's session by id.
r = await a('GET', '/account/sessions');
const others = (r.data?.sessions ?? []).filter((s) => !s.current);
ok(others.length >= 1, 'the session list shows the other visitor');
if (others[0]) {
  r = await a('DELETE', `/account/sessions/${others[0].id}`);
  ok(r.status === 403, `ending another visitor's session is refused (got ${r.status})`);
}
r = await b('GET', '/auth/me');
ok(r.status === 200, "the other visitor's session still works");
r = await anon('POST', '/auth/password/forgot', { email: demo.email });
ok(r.status === 400, 'password reset is refused for demo accounts');
for (let i = 0; i < 12; i += 1) await anon('POST', '/auth/login', { email: demos[1].email, password: 'wrong-password' });
r = await anon('POST', '/auth/login', { email: demos[1].email, password: demos[1].password });
ok(r.status === 200 || r.status === 429, `wrong passwords can't lock a demo account (got ${r.status}; 429 only if this IP's own limit is used up)`);
r = await anon('POST', '/auth/register', { name: 'Squatter', email: 'maya@demo.notespace.test', password: 'password123' });
ok(r.status === 400 || r.status === 409, 'demo addresses cannot be registered');
r = await anon('POST', '/auth/register', { name: 'Squatter', email: 'new@demo.notespace.test', password: 'password123' });
ok(r.status === 201, 'other addresses on the demo domain are ordinary accounts (only the listed ones are demos)');
ok(r.status !== 201 || r.data.user.isDemo === false, '... and are not marked as demo');

// --- Ordinary accounts: not restricted, can't pose as demo, data isolated ---
const u = client();
const stamp = Date.now();
r = await u('POST', '/auth/register', { name: 'Ordinary', email: `ordinary${stamp}@t.dev`, password: 'password123' });
ok(r.status === 201 && r.data.user.isDemo === false, 'ordinary account is not a demo');
r = await u('PATCH', '/account/profile', { name: 'Still me' }, { 'x-demo': '1' });
ok(r.status === 200, 'ordinary accounts can change their profile (demo rules do not apply)');
r = await u('POST', '/notes', { title: 'Private', content: '<p>mine</p>' });
const privateId = r.data?.note?.id;
r = await a('GET', `/notes/${privateId}`);
ok(r.status === 404, "a demo visitor can't read an ordinary user's note");
r = await a('PATCH', `/notes/${privateId}`, { title: 'hacked', baseRevision: 0 });
ok(r.status === 404, "a demo visitor can't edit an ordinary user's note");
r = await u('PATCH', `/notes/${privateId}`, { title: 'Edited without revision' });
ok(r.status === 200, 'ordinary accounts may still save without baseRevision (unchanged behaviour)');

// --- Two visitors editing the same note ---
r = await a('POST', '/notes', { title: 'Shared', content: '<p>start</p>' });
const shared = r.data.note;
r = await a('PATCH', `/notes/${shared.id}`, { content: '<p>from A</p>', baseRevision: shared.revision });
ok(r.status === 200, 'visitor A saves');
r = await b('PATCH', `/notes/${shared.id}`, { content: '<p>from B</p>', baseRevision: shared.revision });
ok(r.status === 409, "visitor B's save from the old revision is refused, not applied over A's");
r = await b('PATCH', `/notes/${shared.id}`, { content: '<p>from B, no revision</p>' });
ok(r.status === 409, 'a direct API save without baseRevision is refused on demo accounts');
r = await a('GET', `/notes/${shared.id}`);
ok(r.data?.note?.content === '<p>from A</p>', "A's text is what is stored");

// --- Resource limits ---
r = await a('POST', '/notes', { title: 'Big', content: 'x'.repeat(DEMO_LIMITS.contentChars + 1) });
ok(r.status === 413, 'over-long notes are refused on demo accounts');
r = await a('PATCH', `/notes/${shared.id}`, { content: 'x'.repeat(DEMO_LIMITS.contentChars + 1), baseRevision: shared.revision + 1 });
ok(r.status === 413, 'over-long edits are refused on demo accounts');
r = await a('GET', '/notes?limit=200');
const noteCount = r.data.notes.length;
const tasks = [];
for (let i = noteCount + 1; i <= DEMO_LIMITS.notes; i += 1) tasks.push(a('POST', '/notes', { title: `Filler ${i}` }));
await Promise.all(tasks);
r = await a('POST', '/notes', { title: 'One too many' });
ok(r.status === 403, `note ${DEMO_LIMITS.notes + 1} is refused (got ${r.status})`);
for (let i = 0; i < DEMO_LIMITS.folders; i += 1) await a('POST', '/folders', { name: `F${i}` });
r = await a('POST', '/folders', { name: 'One too many' });
ok(r.status === 403, 'folder limit enforced');
r = await a('PATCH', '/account/preferences', { theme: 'dark' });
ok(r.status === 200, 'preferences can still be changed');

// --- Reset while visitors are signed in ---
await resetDemoAccounts();
r = await a('GET', '/auth/me');
ok(r.status === 401, 'after a reset, visitor sessions end');
r = await a('POST', '/auth/login', { email: demo.email, password: demo.password });
ok(r.status === 200, 'visitors can sign in again after a reset');
r = await a('GET', '/notes?limit=200');
ok(!r.data.notes.some((n) => n.title.startsWith('Filler') || n.title === 'Shared'), 'visitor-made notes are gone after the reset');

// Clean up the ordinary accounts made here.
await prisma.user.deleteMany({ where: { email: { in: [`ordinary${stamp}@t.dev`, 'new@demo.notespace.test'] } } });
await prisma.$disconnect();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

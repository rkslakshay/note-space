// Password recovery by email: identical answers for every address, hashed single-use links, expiry,
// replay and race safety, rate limits shared through the database, sign-out everywhere after a reset,
// provider failures, servers without email, production log secrecy and serverless instances.
// Also checks that registration needs no email verification. Starts its own servers (ports
// 4470-4477): development servers writing email to a test outbox, one without email, and production
// serverless instances sending through the real Mailjet driver to a local stand-in for its Send API.
import 'dotenv/config';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';
import { startFakeStorage } from './helpers/fakeSupabaseStorage.mjs';

const prisma = new PrismaClient();
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-reset-outbox-'));
const children = [];
function start(port, env, args = ['src/index.js']) {
  const child = spawn(process.execPath, args, { env: { ...process.env, PORT: String(port), SERVE_FRONTEND: 'false', NODE_ENV: 'development', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.log = '';
  child.stdout.on('data', (d) => { child.log += d; });
  child.stderr.on('data', (d) => { child.log += d; });
  children.push(child);
  return child;
}
async function waitFor(port) {
  for (let i = 0; i < 120; i++) { try { await fetch(`http://localhost:${port}/api/health`); return; } catch { await wait(150); } }
  throw new Error(`server on ${port} did not start`);
}

// Mailjet Send API v3.1 stand-in (see mfa.test.mjs): records messages, can be told to refuse.
const MJ_KEY = 'mj-reset-key', MJ_SECRET = 'mj-reset-secret';
const mailjet = { messages: [], refuse: false };
const mjServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    const authOk = req.headers.authorization === `Basic ${Buffer.from(`${MJ_KEY}:${MJ_SECRET}`).toString('base64')}`;
    if (req.url !== '/v3.1/send' || !authOk) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{}'); }
    const m = JSON.parse(body).Messages[0];
    if (mailjet.refuse) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ Messages: [{ Status: 'error', Errors: [{ ErrorCode: 'mj-0013', StatusCode: 400, ErrorMessage: 'Sender is not validated' }] }] }));
    }
    mailjet.messages.push({ to: m.To[0].Email, text: m.TextPart, html: m.HTMLPart, tag: m.CustomID });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ Messages: [{ Status: 'success', To: [{ Email: m.To[0].Email, MessageUUID: crypto.randomUUID() }] }] }));
  });
});
await new Promise((r) => mjServer.listen(4477, r));
const SK = `sb_secret_${crypto.randomBytes(8).toString('hex')}`;
const storageFake = await startFakeStorage({ port: 4476, secretKey: SK });

const ORIGIN = 'http://localhost:5173';
const A = 'http://localhost:4470/api', B = 'http://localhost:4471/api', LIM = 'http://localhost:4472/api', NOMAIL = 'http://localhost:4473/api';
// TRUST_PROXY lets the tests stand in for different client IPs with X-Forwarded-For.
const shared = { MAIL_DRIVER: 'outbox', MAIL_OUTBOX_DIR: outbox, RATE_LIMIT_STORE: 'database', CLIENT_ORIGIN: ORIGIN, TRUST_PROXY: '1' };
const devA = start(4470, { ...shared, AUTH_RATE_LIMIT: '1000' });
const devB = start(4471, { ...shared, AUTH_RATE_LIMIT: '1000' });
start(4472, { ...shared, AUTH_RATE_LIMIT: '3' });
start(4473, { AUTH_RATE_LIMIT: '1000', MAIL_DRIVER: 'none' });
const prodEnv = {
  VERCEL: '1', NODE_ENV: 'production', CLIENT_ORIGIN: 'http://localhost:4474', AUTH_RATE_LIMIT: '1000', TRUST_PROXY: '1',
  STORAGE_DRIVER: 'supabase', SUPABASE_URL: 'http://localhost:4476', SUPABASE_SECRET_KEY: SK,
  MAIL_DRIVER: 'mailjet', MAILJET_API_KEY: MJ_KEY, MAILJET_API_SECRET: MJ_SECRET, MAILJET_API_URL: 'http://localhost:4477', MAIL_FROM_EMAIL: 'notes@example.org',
};
const prodA = start(4474, prodEnv, ['tests/helpers/vercelLike.mjs', '4474']);
const prodB = start(4475, prodEnv, ['tests/helpers/vercelLike.mjs', '4475']);
await Promise.all([4470, 4471, 4472, 4473, 4474, 4475].map(waitFor));

function client(base = A, origin = ORIGIN) {
  const jar = {};
  const c = async (method, url, body, headers = {}) => {
    const h = { ...headers, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (origin && method !== 'GET' && !('origin' in headers)) h.origin = origin;
    const t0 = performance.now();
    const res = await fetch((c.base || base) + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const ms = performance.now() - t0;
    for (const set of res.headers.getSetCookie()) {
      const [pair] = set.split(';');
      const [k, ...v] = pair.split('=');
      if (!v.join('=') || /Expires=Thu, 01 Jan 1970/i.test(set)) delete jar[k]; else jar[k] = v.join('=');
    }
    c.lastSetCookies = res.headers.getSetCookie();
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, data, text, ms, headers: res.headers };
  };
  c.jar = jar;
  return c;
}

const stamp = Date.now();
const PASSWORD = 'reset test password';
const NEW_PASSWORD = 'a brand new passphrase';
let n = 0;
const newEmail = (label) => `reset-${label}-${stamp}-${n++}@t.dev`;
async function register(base = A, label = 'user', origin = ORIGIN) {
  const c = client(base, origin);
  c.email = newEmail(label);
  const r = await c('POST', '/auth/register', { name: `Reset ${label}`, email: c.email, password: PASSWORD });
  c.id = r.data?.user?.id;
  c.registration = r;
  return c;
}
const anon = (base = A, origin = ORIGIN) => client(base, origin);
const login = async (email, password, base = A) => { const c = client(base); const r = await c('POST', '/auth/login', { email, password }); return { c, r }; };

function outboxMail(to, tag) {
  const files = fs.readdirSync(outbox).sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const m = JSON.parse(fs.readFileSync(path.join(outbox, files[i]), 'utf8'));
    if (m.to === to && (!tag || m.tag === tag)) return m;
  }
  return null;
}
const outboxCount = (to) => fs.readdirSync(outbox).filter((f) => JSON.parse(fs.readFileSync(path.join(outbox, f), 'utf8')).to === to).length;
const tokenIn = (m) => m?.text.match(/#token=([A-Za-z0-9_-]{43})/)?.[1];
// Same derivation as services/passwordReset.js, to check what is stored and to plant extra links.
const RESET_KEY = crypto.createHmac('sha256', process.env.JWT_SECRET).update('notespace-password-reset').digest();
const hashToken = (t) => crypto.createHmac('sha256', RESET_KEY).update(t).digest('hex');
const limitKey = (name, value) => `${name}:${crypto.createHash('sha256').update(String(value)).digest('base64url')}`;
// Test counters only: lets one address ask for more than three links in this run.
const clearEmailLimit = (email) => prisma.rateLimit.deleteMany({ where: { OR: [{ key: limitKey('reset-email', email) }, { key: { startsWith: 'reset-email-ip:' } }, { key: limitKey('reset-device', email) }] } });

async function requestLink(email, base = A) {
  await clearEmailLimit(email);
  const before = outboxCount(email);
  const r = await anon(base)('POST', '/auth/password/forgot', { email });
  for (let i = 0; i < 40 && outboxCount(email) === before; i++) await wait(50);
  return { r, token: tokenIn(outboxMail(email, 'password-reset')) };
}
const reset = (token, password = NEW_PASSWORD, base = A, c = anon(base)) => c('POST', '/auth/password/reset', { token, password });

// --- Registration needs no verification ---
const alice = await register(A, 'alice');
ok(alice.registration.status === 201 && !('verification' in alice.registration.data) && !('emailVerified' in alice.registration.data.user), 'registration returns the account with no verification step');
ok((await alice('GET', '/notes')).status === 200, 'the new account can use its notes immediately');
await wait(200);
ok(outboxCount(alice.email) === 0, 'no verification email is sent after registration');

// An account from before this change (created directly, as older versions did) works as before.
const legacyEmail = newEmail('legacy');
const legacy = await prisma.user.create({ data: { name: 'Legacy', email: legacyEmail, passwordHash: await bcrypt.hash(PASSWORD, 12) } });
ok((await login(legacyEmail, PASSWORD)).r.status === 200, 'an existing account logs in without any verification');

// --- Asking for a link: identical answers for every address ---
const missing = newEmail('nobody');
const [existing, nonexistent] = await Promise.all([
  anon()('POST', '/auth/password/forgot', { email: alice.email }),
  anon()('POST', '/auth/password/forgot', { email: missing }),
]);
ok(existing.status === 202 && nonexistent.status === 202, `both answers are 202 (${existing.status}, ${nonexistent.status})`);
ok(existing.text === nonexistent.text, 'the response bodies are byte-for-byte identical');
ok(!existing.headers.get('set-cookie') && !nonexistent.headers.get('set-cookie'), 'neither sets a cookie');
ok(existing.ms >= 950 && nonexistent.ms >= 950 && Math.abs(existing.ms - nonexistent.ms) < 250, `both take the same fixed time (${Math.round(existing.ms)} vs ${Math.round(nonexistent.ms)} ms)`);
const t2 = await Promise.all([anon()('POST', '/auth/password/forgot', { email: legacyEmail }), anon()('POST', '/auth/password/forgot', { email: newEmail('nobody2') })]);
ok(Math.abs(t2[0].ms - t2[1].ms) < 250 && t2[0].text === t2[1].text, `again with other addresses (${Math.round(t2[0].ms)} vs ${Math.round(t2[1].ms)} ms)`);
await wait(300);
ok(outboxCount(missing) === 0, 'no email goes to an address without an account');
const mail1 = outboxMail(alice.email, 'password-reset');
const token1 = tokenIn(mail1);
ok(!!token1 && mail1.text.includes(`${ORIGIN}/reset-password#token=${token1}`), 'the email links to the app, with the token in the URL fragment');
ok(mail1.html.includes(token1) && /30 minutes/.test(mail1.text) && /works once/.test(mail1.text), 'it says the link works once and when it expires');
ok(!existing.text.includes(token1), 'the API response never contains the token');
let row = await prisma.passwordResetToken.findFirst({ where: { userId: alice.id }, orderBy: { createdAt: 'desc' } });
ok(row.tokenHash === hashToken(token1) && row.tokenHash.length === 64 && !row.tokenHash.includes(token1), 'only an HMAC of the token is stored');
ok(Math.abs(row.expiresAt.getTime() - (row.createdAt.getTime() + 30 * 60 * 1000)) < 5000, 'links expire after 30 minutes');
ok(Buffer.from(token1, 'base64url').length === 32, 'tokens carry 256 random bits');
const r1 = await anon()('POST', '/auth/password/forgot', { email: alice.email.toUpperCase() });
ok(r1.status === 202, 'addresses are matched case-insensitively');
for (const bad of ['not-an-email', '', 'a@b']) ok((await anon()('POST', '/auth/password/forgot', { email: bad })).status === 400, `malformed address rejected: "${bad}"`);
ok((await anon()('POST', '/auth/password/forgot', {})).status === 400, 'missing address rejected');

// --- Using a link ---
let { token } = await requestLink(alice.email);
ok(token && token !== token1, 'a new request sends a new link');
ok((await reset(token1)).data?.details?.[0]?.reason === 'invalid', 'the earlier link stops working once a newer one is sent');
for (const bad of ['short', 'x'.repeat(43).replace(/x$/, '!'), '', 'a'.repeat(44)]) ok((await reset(bad)).status === 400, `malformed token rejected: "${bad.slice(0, 12)}"`);
const forged = crypto.randomBytes(32).toString('base64url');
let r = await reset(forged);
ok(r.status === 400 && r.data.details[0].reason === 'invalid' && /expired or has already been used/.test(r.data.error), 'a made-up token is refused with a plain message');
r = await reset(token, 'short');
ok(r.status === 400 && r.data.details?.[0]?.field === 'password', 'a password under 8 characters is refused');
r = await reset(token, 'é'.repeat(40));
ok(r.status === 400 && r.data.details?.[0]?.field === 'password', 'a password over 72 bytes is refused');
ok((await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } })).usedAt === null, 'an invalid password does not use up the link');

// Signed-in sessions before the reset (two browsers, one of them mid two-step sign-in later)
const s1 = (await login(alice.email, PASSWORD)).c;
const s2 = (await login(alice.email, PASSWORD, B)).c;
ok((await s1('GET', '/auth/me')).status === 200 && (await s2('GET', '/auth/me')).status === 200, 'two sessions are signed in');
const versionBefore = (await prisma.user.findUnique({ where: { id: alice.id } })).tokenVersion;
// A second outstanding link planted directly, to show a reset invalidates every one of them.
const extra = crypto.randomBytes(32).toString('base64url');
await prisma.passwordResetToken.create({ data: { userId: alice.id, tokenHash: hashToken(extra), expiresAt: new Date(Date.now() + 600000) } });

r = await reset(token, NEW_PASSWORD, A, s1);
ok(r.status === 200 && r.data.ok === true && !r.data.user, 'the reset succeeds and does not sign anyone in');
ok(s1.lastSetCookies.some((c) => /^ns_token=;/.test(c) || /^ns_token=.*Expires=Thu, 01 Jan 1970/i.test(c)) && !s1.jar.ns_token, 'the browser that reset is signed out too (cookie cleared)');
ok(!r.text.includes(token), 'the response never echoes the token');
ok((await s2('GET', '/auth/me')).status === 401, 'other sessions are signed out at once');
ok((await prisma.user.findUnique({ where: { id: alice.id } })).tokenVersion === versionBefore + 1, 'the token version moved on, so every older token is dead');
ok((await prisma.userSession.count({ where: { userId: alice.id, revokedAt: null } })) === 0, 'every session in the list is marked ended');
ok((await prisma.passwordResetToken.count({ where: { userId: alice.id, usedAt: null } })) === 0, 'all outstanding reset links are invalidated');
ok((await reset(extra)).status === 400, 'including links that had not been used');
ok((await reset(token)).status === 400, 'replaying the used link fails');
ok((await login(alice.email, PASSWORD)).r.status === 401, 'the old password no longer works');
let after = await login(alice.email, NEW_PASSWORD);
ok(after.r.status === 200, 'the new password logs in (the user must log in again)');
await wait(300);
const notice = outboxMail(alice.email, 'password-reset-notice');
ok(notice && !tokenIn(notice) && !/#token=/.test(notice.text), 'a notice is emailed after the reset, without any link');
let events = (await after.c('GET', '/account/security/events')).data.events.map((e) => e.type);
ok(events.includes('password_reset') && events.includes('password_reset_requested'), 'security history records the request and the reset');
ok(!JSON.stringify(await prisma.securityEvent.findMany({ where: { userId: alice.id } })).match(new RegExp(`${token}|${NEW_PASSWORD}`)), 'history never holds the token or the password');

// --- Expiry ---
({ token } = await requestLink(legacyEmail));
await prisma.passwordResetToken.update({ where: { tokenHash: hashToken(token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
ok((await reset(token)).data?.details?.[0]?.reason === 'invalid', 'an expired link is refused');
ok((await login(legacyEmail, PASSWORD)).r.status === 200, 'and the password is unchanged');

// --- Races ---
({ token } = await requestLink(legacyEmail));
const tries = ['one', 'two', 'three', 'four', 'five'].map((w) => `${w} parallel password`);
const results = await Promise.all(tries.map((p, i) => reset(token, p, i % 2 ? B : A)));
const winners = results.map((x, i) => (x.status === 200 ? tries[i] : null)).filter(Boolean);
ok(winners.length === 1, `five simultaneous uses of one link (two instances): exactly one wins (${results.map((x) => x.status)})`);
ok((await login(legacyEmail, winners[0])).r.status === 200, "and the winner's password is the one set");
// Two different valid links for one account used at the same moment: the account lock serialises them.
const [k1, k2] = [crypto.randomBytes(32).toString('base64url'), crypto.randomBytes(32).toString('base64url')];
await prisma.passwordResetToken.createMany({ data: [k1, k2].map((k) => ({ userId: legacy.id, tokenHash: hashToken(k), expiresAt: new Date(Date.now() + 600000) })) });
const pair = await Promise.all([reset(k1, 'first of two links', A), reset(k2, 'second of two links', B)]);
ok(pair.filter((x) => x.status === 200).length === 1, `two links used at once: the first reset invalidates the other (${pair.map((x) => x.status)})`);

// --- A half-finished two-step sign-in dies with the reset; two-step stays on ---
const bob = await register(A, 'bob');
await bob('POST', '/account/security/challenge', { action: 'mfa_enable', password: PASSWORD });
r = await bob('POST', '/account/mfa/enable', { code: outboxMail(bob.email, 'step-up').text.match(/\b(\d{6})\b/)[1] });
ok(r.status === 200, 'bob turns on two-step sign-in (no verification needed)');
const pending = (await login(bob.email, PASSWORD)).c;
const pendingCode = outboxMail(bob.email, 'login').text.match(/\b(\d{6})\b/)[1];
({ token } = await requestLink(bob.email));
ok((await reset(token)).status === 200, 'bob resets his password');
r = await pending('POST', '/auth/mfa/verify', { code: pendingCode });
ok(r.status === 400 && !pending.jar.ns_token, 'a sign-in started with the old password can no longer be finished');
after = await login(bob.email, NEW_PASSWORD);
ok(after.r.data.mfaRequired === true && !after.c.jar.ns_token, 'two-step sign-in is still required after a reset');

// --- Changing the password in settings invalidates outstanding links ---
({ token } = await requestLink(alice.email));
const aliceNow = (await login(alice.email, NEW_PASSWORD)).c;
r = await aliceNow('POST', '/account/password', { currentPassword: NEW_PASSWORD, newPassword: PASSWORD });
ok(r.status === 200 && (await reset(token)).status === 400, 'a password change makes outstanding reset links stop working');

// --- Isolation ---
const carol = await register(A, 'carol');
({ token } = await requestLink(carol.email));
r = await anon()('POST', '/auth/password/reset', { token, password: NEW_PASSWORD, email: alice.email, userId: alice.id });
ok(r.status === 200, "carol's link resets carol's password (extra fields are ignored)");
ok((await login(alice.email, PASSWORD)).r.status === 200 && (await login(carol.email, NEW_PASSWORD)).r.status === 200, "alice's password is untouched; carol's changed");
ok((await aliceNow('GET', '/auth/me')).status === 200, "alice's session is unaffected by carol's reset");

// --- Rate limits (database-backed, shared by instances) ---
const limited = carol.email, ghost = newEmail('ghost');
await clearEmailLimit(limited);
const series = async (email) => { const out = []; for (const base of [A, B, A, B]) out.push(await anon(base)('POST', '/auth/password/forgot', { email })); return out; };
const [sa, sb] = await Promise.all([series(limited), series(ghost)]);
ok(sa.slice(0, 3).every((x) => x.status === 202) && sa[3].status === 429, `three links an hour per address, counted across instances (${sa.map((x) => x.status)})`);
ok(sb.map((x) => x.status).join() === sa.map((x) => x.status).join() && sb[3].text === sa[3].text, 'the limit behaves identically for an address without an account');
ok(!!sa[3].headers.get('retry-after'), 'with a Retry-After header');
// Per-IP counters from earlier runs of this suite (the window is 15 minutes) would skew the count.
await prisma.rateLimit.deleteMany({ where: { OR: [{ key: { startsWith: 'password-forgot:' } }, { key: { startsWith: 'password-reset:' } }] } });
const ipLimited = await Promise.all([1, 2, 3, 4].map((i) => anon(LIM)('POST', '/auth/password/forgot', { email: newEmail(`ip${i}`) })));
ok(ipLimited.filter((x) => x.status === 429).length === 1, `requests are also limited per IP (${ipLimited.map((x) => x.status)})`);
const resetFlood = [];
for (let i = 0; i < 4; i++) resetFlood.push((await reset(crypto.randomBytes(32).toString('base64url'), NEW_PASSWORD, LIM)).status);
ok(resetFlood.at(-1) === 429, `using links is limited per IP too (${resetFlood})`);

// Someone else exhausting an address can't lock its owner out of recovery.
const target = (await register(A, 'target')).email;
const forgotFrom = (ip, email, c = anon(A)) => c('POST', '/auth/password/forgot', { email }, { 'x-forwarded-for': ip });
await clearEmailLimit(target);
const attacker = [];
for (let i = 0; i < 4; i++) attacker.push((await forgotFrom('203.0.113.7', target)).status);
ok(attacker.slice(0, 3).every((s) => s === 202) && attacker[3] === 429, `one IP gets three requests an hour for an address (${attacker})`);
ok((await forgotFrom('198.51.100.20', target)).status === 202, 'the owner, on another IP, is not blocked by that');
const spread = [];
for (let i = 0; i < 8; i++) spread.push((await forgotFrom(`203.0.113.${20 + i}`, target)).status);
ok(spread.filter((s) => s === 202).length === 6 && spread.at(-1) === 429, `many IPs together get at most ten links an hour for one address (${spread})`);
ok((await forgotFrom('198.51.100.21', target)).status === 429, 'once that is used up, unknown devices are refused, whoever they are');
const ghostSpread = [];
const ghostTarget = newEmail('ghost-target');
for (let i = 0; i < 12; i++) ghostSpread.push((await forgotFrom(`203.0.113.${60 + i}`, ghostTarget)).status);
ok(ghostSpread.slice(0, 10).every((s) => s === 202) && ghostSpread.slice(10).every((s) => s === 429), `an address without an account is limited the same way (${ghostSpread})`);
const ownerDevice = (await login(target, PASSWORD)).c;
ok(ownerDevice.lastSetCookies.some((c) => /^ns_device=/.test(c) && /HttpOnly/i.test(c) && /Path=\/api\/auth/.test(c)), 'signing in marks the device (httpOnly cookie, auth paths only)');
ok(!ownerDevice.lastSetCookies.find((c) => c.startsWith('ns_device=')).includes(target.split('@')[0]), 'the marker reveals nothing about the address');
const owned = [];
for (let i = 0; i < 4; i++) owned.push((await forgotFrom('203.0.113.99', target, ownerDevice)).status);
ok(owned.slice(0, 3).every((s) => s === 202) && owned[3] === 429, `a device that signed in to the account still gets its own three links an hour (${owned})`);
const fakeDevice = anon(A); fakeDevice.jar.ns_device = ownerDevice.jar.ns_device.replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'));
ok((await forgotFrom('198.51.100.22', target, fakeDevice)).status === 429, 'a forged device marker gets no extra allowance');
const otherAccountDevice = (await login(alice.email, PASSWORD)).c;
ok((await forgotFrom('198.51.100.23', target, otherAccountDevice)).status === 429, "another account's device marker gets none either");

// --- CSRF / origin ---
const evil = { origin: 'https://evil.example' };
ok((await anon()('POST', '/auth/password/forgot', { email: alice.email }, evil)).status === 403, 'forgot-password rejects a foreign Origin');
ok((await anon()('POST', '/auth/password/reset', { token: forged, password: NEW_PASSWORD }, evil)).status === 403, 'reset rejects a foreign Origin');

// --- Without email ---
const nomail = await register(NOMAIL, 'nomail');
const nm = await Promise.all([anon(NOMAIL)('POST', '/auth/password/forgot', { email: nomail.email }), anon(NOMAIL)('POST', '/auth/password/forgot', { email: newEmail('nm-ghost') })]);
ok(nm.every((x) => x.status === 503) && nm[0].text === nm[1].text && /isn’t available/.test(nm[0].data.error), 'without email: a clear 503, the same for every address, nothing pretends to send');
ok(nomail.registration.status === 201 && (await nomail('GET', '/auth/me')).status === 200, 'and registration still works');
ok((await prisma.passwordResetToken.count({ where: { userId: nomail.id } })) === 0, 'no link is created');

// --- Production: serverless instances, real Mailjet driver, provider failure, log secrecy ---
const PA = 'http://localhost:4474/api', PB = 'http://localhost:4475/api', PO = 'http://localhost:4474';
const prod = await register(PA, 'prod', PO);
ok(prod.registration.status === 201 && !mailjet.messages.some((m) => m.to === prod.email), 'production registration sends no email');
const pf = await Promise.all([anon(PA, PO)('POST', '/auth/password/forgot', { email: prod.email }), anon(PA, PO)('POST', '/auth/password/forgot', { email: newEmail('prod-ghost') })]);
ok(pf[0].status === 202 && pf[0].text === pf[1].text && Math.abs(pf[0].ms - pf[1].ms) < 250, 'production: identical fixed-time answers');
await wait(300);
const prodMail = mailjet.messages.filter((m) => m.to === prod.email && m.tag === 'password-reset').at(-1);
const prodToken = tokenIn(prodMail);
ok(prodMail && prodMail.text.includes(`${PO}/reset-password#token=`), 'production: link sent through Mailjet');
ok(/waitUntil registered/.test(prodA.log), 'production: sending is kept alive past the response (waitUntil)');
r = await reset(prodToken, NEW_PASSWORD, PB, client(PB, PO));
ok(r.status === 200, 'serverless: link requested on one instance, used on another');
ok((await client(PA, PO)('POST', '/auth/login', { email: prod.email, password: NEW_PASSWORD })).status === 200, 'and the new password works there');
mailjet.refuse = true;
const down = await Promise.all([anon(PA, PO)('POST', '/auth/password/forgot', { email: prod.email }), anon(PA, PO)('POST', '/auth/password/forgot', { email: newEmail('prod-ghost2') })]);
ok(down[0].status === 202 && down[0].text === down[1].text, 'provider refusing: the answer is unchanged, so it reveals nothing');
await wait(400);
mailjet.refuse = false;
const prodLogs = prodA.log + prodB.log;
ok(/Password reset email not sent: Mailjet did not accept the message/.test(prodLogs), 'the failure is logged');
const unsentRow = await prisma.passwordResetToken.findFirst({ where: { userId: prod.id }, orderBy: { createdAt: 'desc' } });
ok(!!unsentRow && !prodLogs.includes(unsentRow.tokenHash), 'without the link or its hash');
const sentTokens = mailjet.messages.map(tokenIn).filter(Boolean);
const devTokens = fs.readdirSync(outbox).map((f) => tokenIn(JSON.parse(fs.readFileSync(path.join(outbox, f), 'utf8')))).filter(Boolean);
ok(sentTokens.length >= 1 && !sentTokens.some((t) => prodLogs.includes(t)), 'no reset token ever appears in production logs');
ok(!devTokens.some((t) => (devA.log + devB.log).includes(t)), 'nor in the test servers’ logs (the outbox driver files them, never prints)');
ok(!prodLogs.includes(NEW_PASSWORD) && !prodLogs.includes(PASSWORD), 'passwords never appear in logs');

// --- Account deletion removes reset links ---
({ token } = await requestLink(carol.email));
const carolNow = (await login(carol.email, NEW_PASSWORD)).c;
await carolNow('DELETE', '/account', { password: NEW_PASSWORD, confirmation: 'DELETE' });
ok((await prisma.passwordResetToken.count({ where: { userId: carol.id } })) === 0, 'account deletion removes its reset links');
ok((await reset(token)).status === 400, 'and they no longer work');

// Clean up the accounts this suite made.
const leftovers = await prisma.user.findMany({ where: { email: { contains: `-${stamp}-` } }, select: { id: true } });
await prisma.user.deleteMany({ where: { id: { in: leftovers.map((u) => u.id) } } });

for (const c of children) c.kill();
mjServer.close();
await storageFake.close();
await prisma.$disconnect();
fs.rmSync(outbox, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

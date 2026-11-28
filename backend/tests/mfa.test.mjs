// Email verification, two-step sign-in (email codes), recovery codes, email change, sessions and
// security history. Starts its own servers (ports 4460-4466): development servers that write email to a
// test outbox (MAIL_DRIVER=outbox), one without email, and production serverless instances that send
// through the real Mailjet driver to a local stand-in for Mailjet's Send API v3.1.
import 'dotenv/config';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { startFakeStorage } from './helpers/fakeSupabaseStorage.mjs';

const prisma = new PrismaClient();
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-outbox-'));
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

// A stand-in for Mailjet's Send API v3.1: checks Basic auth and the documented request shape, records
// messages, and can be told to refuse (as Mailjet does, per message, under Messages[].Errors).
const MJ_KEY = 'mj-public-key', MJ_SECRET = 'mj-private-secret';
const mailjet = { messages: [], refuse: false, requests: 0 };
const mjServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    mailjet.requests++;
    const authOk = req.headers.authorization === `Basic ${Buffer.from(`${MJ_KEY}:${MJ_SECRET}`).toString('base64')}`;
    if (req.url !== '/v3.1/send' || req.method !== 'POST' || !authOk) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"ErrorMessage":"API key authentication/authorization failure"}'); }
    const data = JSON.parse(body);
    const m = data.Messages[0];
    if (mailjet.refuse) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ Messages: [{ Status: 'error', Errors: [{ ErrorCode: 'send-0003', StatusCode: 400, ErrorMessage: 'At least "HTMLPart", "TextPart" or "TemplateID" must be provided.' }] }] }));
    }
    mailjet.messages.push({ from: m.From.Email, to: m.To[0].Email, subject: m.Subject, text: m.TextPart, html: m.HTMLPart, tag: m.CustomID });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ Messages: [{ Status: 'success', To: [{ Email: m.To[0].Email, MessageUUID: crypto.randomUUID(), MessageID: 1 }] }] }));
  });
});
await new Promise((r) => mjServer.listen(4466, r));
const SK = `sb_secret_${crypto.randomBytes(8).toString('hex')}`;
const storageFake = await startFakeStorage({ port: 4465, secretKey: SK });

const A = 'http://localhost:4460/api', B = 'http://localhost:4461/api', NOMAIL = 'http://localhost:4462/api';
start(4460, { AUTH_RATE_LIMIT: '1000', MAIL_DRIVER: 'outbox', MAIL_OUTBOX_DIR: outbox });
start(4461, { AUTH_RATE_LIMIT: '1000', MAIL_DRIVER: 'outbox', MAIL_OUTBOX_DIR: outbox, CLIENT_ORIGIN: 'http://localhost:5173' });
start(4462, { AUTH_RATE_LIMIT: '1000', MAIL_DRIVER: 'none' });
const prodEnv = (port) => ({
  VERCEL: '1', NODE_ENV: 'production', CLIENT_ORIGIN: 'http://localhost:4463', AUTH_RATE_LIMIT: '1000', TRUST_PROXY: '1',
  STORAGE_DRIVER: 'supabase', SUPABASE_URL: 'http://localhost:4465', SUPABASE_SECRET_KEY: SK,
  MAIL_DRIVER: 'mailjet', MAILJET_API_KEY: MJ_KEY, MAILJET_API_SECRET: MJ_SECRET, MAILJET_API_URL: 'http://localhost:4466', MAIL_FROM_EMAIL: 'notes@example.org',
});
const prodA = start(4463, prodEnv(4463), ['tests/helpers/vercelLike.mjs', '4463']);
const prodB = start(4464, prodEnv(4464), ['tests/helpers/vercelLike.mjs', '4464']);
await Promise.all([4460, 4461, 4462, 4463, 4464].map(waitFor));

function client(base = A, origin) {
  const jar = {};
  const c = async (method, url, body, headers = {}) => {
    const h = { ...headers, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (origin && method !== 'GET') h.origin = origin;
    const res = await fetch((c.base || base) + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const set of res.headers.getSetCookie()) {
      const [pair] = set.split(';');
      const [k, ...v] = pair.split('=');
      if (!v.join('=') || /Expires=Thu, 01 Jan 1970/i.test(set)) delete jar[k]; else jar[k] = v.join('=');
    }
    c.lastSetCookies = res.headers.getSetCookie();
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
    return { status: res.status, data };
  };
  c.jar = jar;
  return c;
}
const stamp = Date.now();
const PASSWORD = 'mfa test password';
let n = 0;
const newEmail = (label) => `mfa-${label}-${stamp}-${n++}@t.dev`;

// Newest outbox message to `to` (optionally with a tag), and the 6-digit code in it.
function lastMail(to, tag) {
  const files = fs.readdirSync(outbox).sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const m = JSON.parse(fs.readFileSync(path.join(outbox, files[i]), 'utf8'));
    if (m.to === to && (!tag || m.tag === tag)) return m;
  }
  return null;
}
const codeIn = (m) => m?.text.match(/\b(\d{6})\b/)?.[1];
const mailCount = () => fs.readdirSync(outbox).length;
const backdate = (id, seconds) => prisma.$executeRaw`UPDATE "AuthChallenge" SET "lastSentAt" = "lastSentAt" - ${seconds}::int * interval '1 second' WHERE "id" = ${id}`;
const latestChallenge = (userId, purpose) => prisma.authChallenge.findFirst({ where: { userId, purpose }, orderBy: { createdAt: 'desc' } });
const wrongCode = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

async function register(base = A, label = 'user') {
  const c = client(base);
  c.email = newEmail(label);
  const r = await c('POST', '/auth/register', { name: `Tess ${label}`, email: c.email, password: PASSWORD });
  c.id = r.data?.user?.id;
  c.registration = r;
  return c;
}
async function verifyEmailOf(c) {
  const code = codeIn(lastMail(c.email, 'verify-email'));
  return c('POST', '/account/email/verify', { code });
}
async function enableMfa(c) {
  const start = await c('POST', '/account/security/challenge', { action: 'mfa_enable', password: PASSWORD });
  const code = codeIn(lastMail(c.email, 'step-up'));
  const enabled = await c('POST', '/account/mfa/enable', { code });
  return { start, enabled, code };
}
async function loginStep1(email, base = A) {
  const c = client(base);
  const r = await c('POST', '/auth/login', { email, password: PASSWORD });
  return { c, r };
}

// --- Configuration guards ---
const boot = (env) => spawnSync(process.execPath, ['-e', "import('./src/config.js').then(() => console.log('CONFIG_OK'))"], { env: { PATH: process.env.PATH, DATABASE_URL: 'postgresql://u:p@localhost:5432/x', JWT_SECRET: 'x'.repeat(40), ...env }, encoding: 'utf8' });
const out = (r) => r.stdout + r.stderr;
ok(/would expose sign-in codes/.test(out(boot({ NODE_ENV: 'production', CLIENT_ORIGIN: 'https://n.example', MAIL_DRIVER: 'console' }))), 'production refuses the console mail driver');
ok(/would expose sign-in codes/.test(out(boot({ NODE_ENV: 'production', CLIENT_ORIGIN: 'https://n.example', MAIL_DRIVER: 'outbox', MAIL_OUTBOX_DIR: '/tmp/x' }))), 'production refuses the test outbox');
ok(/needs MAILJET_API_KEY/.test(out(boot({ MAIL_DRIVER: 'mailjet' }))), 'Mailjet without credentials is refused');
ok(/MAIL_FROM_EMAIL must be an email/.test(out(boot({ MAIL_DRIVER: 'mailjet', MAILJET_API_KEY: 'k', MAILJET_API_SECRET: 's', MAIL_FROM_EMAIL: 'nope' }))), 'invalid sender address is refused');
ok(/CONFIG_OK/.test(out(boot({ NODE_ENV: 'production', CLIENT_ORIGIN: 'https://n.example' }))), 'production defaults to no email (features off), not to printing codes');

// --- Registration and email verification ---
const alice = await register(A, 'alice');
let r = alice.registration;
ok(r.status === 201 && r.data.user.emailVerified === false && r.data.user.mfaEnabled === false, 'new accounts start unverified, without two-step sign-in');
ok(r.data.verification.sent === true && !!r.data.verification.expiresAt, 'registration sends a verification code');
const verifyMail = lastMail(alice.email, 'verify-email');
const firstCode = codeIn(verifyMail);
ok(!!firstCode && /expires in 10 minutes/.test(verifyMail.text) && verifyMail.html.includes(firstCode), 'the email holds a 6-digit code and says when it expires');
let ch = await latestChallenge(alice.id, 'verify_email');
ok(ch.codeHash.length === 64 && ch.codeHash !== firstCode && !ch.codeHash.includes(firstCode), 'only a hash of the code is stored');
r = await alice('POST', '/account/email/verify', { code: wrongCode(firstCode) });
ok(r.status === 400 && r.data.details[0].reason === 'incorrect' && r.data.details[0].attemptsLeft === 4, 'a wrong code is refused, with tries left');
for (const bad of ['12345', 'abcdef', '1234567', '']) ok((await alice('POST', '/account/email/verify', { code: bad })).status === 400, `malformed code rejected: "${bad}"`);
r = await alice('POST', '/account/email/verification');
ok(r.status === 429 && r.data.details[0].reason === 'cooldown', 'resending within a minute is refused');
await backdate(ch.id, 61);
r = await alice('POST', '/account/email/verification');
const secondCode = codeIn(lastMail(alice.email, 'verify-email'));
ok(r.status === 200 && secondCode && r.data.email.includes('•'), 'after the cooldown a new code is sent (address shown masked)');
if (secondCode !== firstCode) ok((await alice('POST', '/account/email/verify', { code: firstCode })).status === 400, 'the earlier code no longer works');
r = await alice('POST', '/account/email/verify', { code: secondCode });
ok(r.status === 200 && r.data.user.emailVerified === true, 'the right code verifies the address');
ok((await alice('POST', '/account/email/verify', { code: secondCode })).status === 400, 'a used code cannot be used again');
ok((await alice('POST', '/account/email/verification')).status === 400, 'no codes for an address that is already verified');

// Expiry and the attempt limit
const exp = await register(A, 'expiry');
ch = await latestChallenge(exp.id, 'verify_email');
await prisma.authChallenge.update({ where: { id: ch.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
r = await verifyEmailOf(exp);
ok(r.status === 400 && r.data.details[0].reason === 'missing', 'an expired code is refused (no live challenge)');
const lock = await register(A, 'lock');
const lockCode = codeIn(lastMail(lock.email, 'verify-email'));
const statuses = [];
for (let i = 0; i < 5; i++) statuses.push((await lock('POST', '/account/email/verify', { code: wrongCode(lockCode) })).data.details[0].reason);
ok(statuses.slice(0, 4).every((s) => s === 'incorrect') && statuses[4] === 'locked', `five wrong tries lock the code (${statuses})`);
r = await lock('POST', '/account/email/verify', { code: lockCode });
ok(r.status === 429 || r.status === 400, 'after the limit, even the right code is refused');
ok(!(await prisma.user.findUnique({ where: { id: lock.id } })).emailVerifiedAt, 'and the address stays unverified');

// Parallel guessing gets no extra tries
const race = await register(A, 'race');
const raceCode = codeIn(lastMail(race.email, 'verify-email'));
const guesses = await Promise.all(Array.from({ length: 12 }, () => race('POST', '/account/email/verify', { code: wrongCode(raceCode) })));
ch = await latestChallenge(race.id, 'verify_email');
ok(ch.attempts === 5 && guesses.filter((g) => g.data?.details?.[0]?.reason === 'incorrect').length <= 5, `12 parallel guesses: only 5 were checked (attempts ${ch.attempts})`);

// --- Turning on two-step sign-in ---
const bob = await register(A, 'bob');
ok((await bob('POST', '/account/security/challenge', { action: 'mfa_enable', password: PASSWORD })).status === 400, 'two-step sign-in needs a verified email');
await verifyEmailOf(bob);
r = await bob('POST', '/account/security/challenge', { action: 'mfa_enable', password: 'wrong password' });
ok(r.status === 400 && r.data.details[0].field === 'password', 'turning it on needs the password');
ok((await bob('POST', '/account/security/challenge', { action: 'mfa_disable', password: PASSWORD })).status === 409, "can't ask to turn off what isn't on");
ok((await bob('POST', '/account/security/challenge', { action: 'something', password: PASSWORD })).status === 400, 'unknown actions rejected');
const before = mailCount();
const en = await enableMfa(bob);
ok(en.start.status === 200 && mailCount() === before + 1, 'a confirmation code is emailed');
ok(en.enabled.status === 200 && en.enabled.data.recoveryCodes.length === 10, 'turning it on returns 10 recovery codes, once');
const codes = en.enabled.data.recoveryCodes;
ok(new Set(codes).size === 10 && codes.every((c) => /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(c)), 'recovery codes are unique and unambiguous');
const stored = await prisma.recoveryCode.findMany({ where: { userId: bob.id } });
ok(stored.length === 10 && stored.every((s) => s.codeHash.length === 64 && !codes.some((c) => s.codeHash.includes(c.replace('-', '')))), 'only hashes of the recovery codes are stored');
ok((await bob('GET', '/auth/me')).data.user.mfaEnabled === true, 'the account shows two-step sign-in on');
r = await bob('GET', '/account/security');
ok(r.data.security.mfaEnabled && r.data.security.recoveryCodesRemaining === 10 && r.data.security.emailVerified, 'security overview');

// --- Two-step login ---
let { c: login, r: step1 } = await loginStep1(bob.email);
ok(step1.status === 200 && step1.data.mfaRequired === true && step1.data.method === 'email' && !step1.data.user, 'password alone returns a challenge, not a user');
ok(!login.lastSetCookies.some((s) => s.startsWith('ns_token=') && !/Expires=Thu, 01 Jan 1970/.test(s)), 'no session cookie before the second step');
ok(login.lastSetCookies.some((s) => /^ns_mfa=/.test(s) && /HttpOnly/i.test(s) && /SameSite=Strict/i.test(s) && /Path=\/api\/auth/.test(s)), 'the pending login is bound by an httpOnly, SameSite=Strict cookie');
ok(step1.data.email.includes('•') && !step1.data.email.includes(bob.email.split('@')[0]), 'the address is masked');
ok((await login('GET', '/auth/me')).status === 401, 'nothing is accessible before the second step');
const loginCode = codeIn(lastMail(bob.email, 'login'));
r = await login('POST', '/auth/mfa/verify', { code: wrongCode(loginCode) });
ok(r.status === 400 && r.data.details[0].reason === 'incorrect', 'wrong code refused');
const stolen = client(A); // the code alone, from another browser
ok((await stolen('POST', '/auth/mfa/verify', { code: loginCode })).data.details[0].reason === 'restart', 'the code alone (without the pending-login cookie) is useless');
const forged = client(A); forged.jar.ns_mfa = `${login.jar.ns_mfa.split('.')[0]}.${crypto.randomBytes(32).toString('base64url')}`;
ok((await forged('POST', '/auth/mfa/verify', { code: loginCode })).data.details[0].reason === 'restart', 'a forged binding secret is refused');
r = await login('POST', '/auth/mfa/verify', { code: loginCode });
ok(r.status === 200 && r.data.user.id === bob.id && !!login.jar.ns_token && !login.jar.ns_mfa, 'the right code issues the session and clears the pending cookie');
ok((await login('GET', '/auth/me')).status === 200, 'signed in');
const replay = client(A); replay.jar.ns_mfa = `${(await latestChallenge(bob.id, 'login')).id}.x`;
ok((await replay('POST', '/auth/mfa/verify', { code: loginCode })).status === 400, 'replaying a used code fails');

// Parallel correct submissions produce one session only
({ c: login } = await loginStep1(bob.email));
const parallelCode = codeIn(lastMail(bob.email, 'login'));
const sessionsBefore = await prisma.userSession.count({ where: { userId: bob.id } });
const both = await Promise.all([1, 2, 3].map(() => login('POST', '/auth/mfa/verify', { code: parallelCode })));
ok(both.filter((x) => x.status === 200).length === 1, `three simultaneous submissions of the right code: one wins (${both.map((x) => x.status)})`);
ok((await prisma.userSession.count({ where: { userId: bob.id } })) === sessionsBefore + 1, 'exactly one session was created');

// The challenge works across instances (serverless): password on A, code on B
({ c: login } = await loginStep1(bob.email, A));
login.base = B;
r = await login('POST', '/auth/mfa/verify', { code: codeIn(lastMail(bob.email, 'login')) }, { origin: 'http://localhost:5173' });
ok(r.status === 200, 'password on one instance, code on another');

// Expiry, resend and lock for login challenges
({ c: login } = await loginStep1(bob.email));
r = await login('POST', '/auth/mfa/resend');
ok(r.status === 429, 'login code resend has a cooldown');
ch = await latestChallenge(bob.id, 'login');
await backdate(ch.id, 61);
const oldLogin = codeIn(lastMail(bob.email, 'login'));
r = await login('POST', '/auth/mfa/resend');
const newLogin = codeIn(lastMail(bob.email, 'login'));
ok(r.status === 200 && r.data.emailSent === true, 'a new login code after the cooldown');
if (newLogin !== oldLogin) ok((await login('POST', '/auth/mfa/verify', { code: oldLogin })).status === 400, 'the earlier login code no longer works');
await prisma.authChallenge.update({ where: { id: ch.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
r = await login('POST', '/auth/mfa/verify', { code: newLogin });
ok(r.status === 400 && r.data.details[0].reason === 'expired', 'an expired login code is refused');
({ c: login } = await loginStep1(bob.email));
const lc = codeIn(lastMail(bob.email, 'login'));
for (let i = 0; i < 5; i++) await login('POST', '/auth/mfa/verify', { code: wrongCode(lc) });
r = await login('POST', '/auth/mfa/verify', { code: lc });
ok(r.status === 429 && !login.jar.ns_token, 'five wrong login codes lock the attempt, even for the right code');

// Recovery codes
({ c: login } = await loginStep1(bob.email));
r = await login('POST', '/auth/mfa/verify', { recoveryCode: codes[0].toLowerCase() });
ok(r.status === 200 && r.data.recoveryCodesRemaining === 9 && !!login.jar.ns_token, 'a recovery code signs in (case-insensitive) and says how many are left');
({ c: login } = await loginStep1(bob.email));
r = await login('POST', '/auth/mfa/verify', { recoveryCode: codes[0] });
ok(r.status === 400 && !login.jar.ns_token, 'a recovery code works only once');
r = await login('POST', '/auth/mfa/verify', { recoveryCode: 'AAAAA-BBBBB' });
ok(r.status === 400, 'made-up recovery codes fail');
ok((await prisma.recoveryCode.count({ where: { userId: bob.id, usedAt: { not: null } } })) === 1, 'the used code is marked used');

// Regenerating recovery codes invalidates the old ones
r = await bob('POST', '/account/security/challenge', { action: 'recovery_codes', password: PASSWORD });
r = await bob('POST', '/account/mfa/recovery-codes', { code: codeIn(lastMail(bob.email, 'step-up')) });
ok(r.status === 200 && r.data.recoveryCodes.length === 10 && !r.data.recoveryCodes.includes(codes[1]), 'new recovery codes after password and emailed code');
({ c: login } = await loginStep1(bob.email));
ok((await login('POST', '/auth/mfa/verify', { recoveryCode: codes[1] })).status === 400, 'old recovery codes stop working');
const newCodes = r.data.recoveryCodes;

// Isolation: another user's code or challenge is useless
const carol = await register(A, 'carol');
await verifyEmailOf(carol);
await carol('POST', '/account/security/challenge', { action: 'mfa_enable', password: PASSWORD });
r = await bob('POST', '/account/mfa/disable', { code: codeIn(lastMail(carol.email, 'step-up')) });
ok(r.status === 400 && (await prisma.user.findUnique({ where: { id: bob.id } })).mfaEnabled, "another user's code can't change my settings");
({ c: login } = await loginStep1(bob.email));
ok((await login('POST', '/auth/mfa/verify', { recoveryCode: newCodes[0].replace(/./, (c) => (c === 'Z' ? 'Y' : 'Z')) })).status === 400, 'near-miss recovery codes fail');

// CSRF / origin on the new endpoints
const evil = { origin: 'https://evil.example' };
ok((await login('POST', '/auth/mfa/verify', { code: '123456' }, evil)).status === 403, 'second step rejects a foreign Origin');
for (const [u, b] of [['/account/security/challenge', { action: 'mfa_disable', password: PASSWORD }], ['/account/mfa/disable', { code: '123456' }], ['/account/email/change', { newEmail: 'x@t.dev', password: PASSWORD }], ['/account/sessions/revoke-others', {}]]) {
  ok((await bob('POST', u, b, evil)).status === 403, `${u} rejects a foreign Origin`);
}
for (const [m, u] of [['GET', '/account/security'], ['GET', '/account/sessions'], ['GET', '/account/security/events'], ['POST', '/account/email/verification'], ['POST', '/account/mfa/enable']]) {
  ok((await client(A)(m, u, m === 'GET' ? undefined : {})).status === 401, `${m} ${u} needs a session`);
}

// Turning it off: emailed code, or password plus a recovery code
r = await bob('POST', '/account/security/challenge', { action: 'mfa_disable', password: PASSWORD });
r = await bob('POST', '/account/mfa/disable', { code: codeIn(lastMail(bob.email, 'step-up')) });
ok(r.status === 200, 'turned off with the emailed code');
ok((await prisma.recoveryCode.count({ where: { userId: bob.id } })) === 0, 'its recovery codes are deleted');
({ r } = await loginStep1(bob.email));
ok(r.status === 200 && r.data.user && !r.data.mfaRequired, 'login is one step again');
const en2 = await enableMfa(bob);
const codes2 = en2.enabled.data.recoveryCodes;
ok((await bob('POST', '/account/mfa/disable', { password: 'wrong password', recoveryCode: codes2[0] })).status === 400, 'recovery-code removal needs the right password');
ok((await bob('POST', '/account/mfa/disable', { password: PASSWORD, recoveryCode: 'AAAAA-BBBBB' })).status === 400, 'and a real recovery code');
ok((await bob('POST', '/account/mfa/disable', { password: PASSWORD, recoveryCode: codes2[0] })).status === 200, 'password plus recovery code turns it off (lost email access)');

// --- Changing the email address ---
const dave = await register(A, 'dave');
await verifyEmailOf(dave);
const daveNew = newEmail('dave-new');
ok((await dave('POST', '/account/email/change', { newEmail: daveNew, password: 'wrong password' })).status === 400, 'email change needs the password');
ok((await dave('POST', '/account/email/change', { newEmail: alice.email, password: PASSWORD })).status === 409, 'an address in use is refused');
ok((await dave('POST', '/account/email/change', { newEmail: dave.email, password: PASSWORD })).status === 400, 'the same address is refused');
r = await dave('POST', '/account/email/change', { newEmail: daveNew, password: PASSWORD });
ok(r.status === 200 && r.data.email.includes('•'), 'a code goes to the new address');
await wait(300);
ok(lastMail(dave.email, 'email-change-notice')?.text.includes(daveNew), 'the current address is told about the request');
ok(!codeIn(lastMail(dave.email, 'email-change-notice')), 'the notice to the old address holds no code');
ok((await dave('GET', '/account/security')).data.security.pendingEmail?.includes('•'), 'the pending change shows in settings');
r = await dave('POST', '/account/email/change/confirm', { code: codeIn(lastMail(daveNew, 'change-email')) });
ok(r.status === 200 && r.data.user.email === daveNew && r.data.user.emailVerified, 'confirming switches the address, verified');
ok((await client(A)('POST', '/auth/login', { email: daveNew, password: PASSWORD })).status === 200, 'login with the new address');
ok((await client(A)('POST', '/auth/login', { email: dave.email, password: PASSWORD })).status === 401, 'the old address no longer logs in');

// --- Sessions ---
const s1 = client(A), s2 = client(A);
await s1('POST', '/auth/login', { email: daveNew, password: PASSWORD });
await s2('POST', '/auth/login', { email: daveNew, password: PASSWORD }, { 'user-agent': 'Mozilla/5.0 (Android 14) TestPhone' });
r = await s1('GET', '/account/sessions');
const mine = r.data.sessions;
ok(r.status === 200 && mine.length >= 3 && mine.filter((s) => s.current).length === 1, 'sessions are listed, current one marked');
ok(mine.some((s) => /TestPhone/.test(s.userAgent)), 'each session shows its device');
const other = mine.find((s) => /TestPhone/.test(s.userAgent));
ok((await alice('DELETE', `/account/sessions/${other.id}`)).status === 404, "can't end another user's session");
r = await s1('DELETE', `/account/sessions/${other.id}`);
ok(r.status === 200 && (await s2('GET', '/auth/me')).status === 401, 'ending a session signs that device out at once');
ok((await s1('GET', '/auth/me')).status === 200, 'other sessions keep working');
r = await s1('POST', '/account/sessions/revoke-others');
ok(r.status === 200 && (await dave('GET', '/auth/me')).status === 401, 'sign out everywhere else');
ok((await s1('GET', '/auth/me')).status === 200 && (await s1('GET', '/account/sessions')).data.sessions.length === 1, 'this device stays, alone');
await s1('POST', '/auth/logout');
ok((await prisma.userSession.count({ where: { userId: dave.id, revokedAt: null } })) === 0, 'logout ends the session in the list too');

// --- Security history ---
const ev = (await bob('GET', '/account/security/events')).data.events.map((e) => e.type);
for (const t of ['email_verified', 'mfa_enabled', 'mfa_challenge', 'mfa_success', 'login_success', 'mfa_failed', 'recovery_code_used', 'recovery_codes_regenerated', 'mfa_disabled']) {
  ok(ev.includes(t), `history records ${t}`);
}
await client(A)('POST', '/auth/login', { email: bob.email, password: 'wrong password' });
ok((await bob('GET', '/account/security/events')).data.events[0].type === 'login_failed', 'failed logins are recorded');
const allEvents = JSON.stringify(await prisma.securityEvent.findMany({ where: { userId: { in: [bob.id, alice.id, dave.id] } } }));
ok(![PASSWORD, loginCode, firstCode, codes[0], newCodes[0]].some((secret) => allEvents.includes(secret)), 'history never contains passwords, codes or recovery codes');
ok(!(await alice('GET', '/account/security/events')).data.events.some((e) => e.type === 'mfa_enabled'), "each user sees only their own history");

// --- No email provider ---
const nomail = await register(NOMAIL, 'nomail');
ok(nomail.registration.status === 201 && nomail.registration.data.verification.sent === false, 'without email, registration still works and says nothing was sent');
r = await nomail('POST', '/account/email/verification');
ok(r.status === 503 && /isn’t set up/.test(r.data.error), 'asking for a code explains that email is not configured');
ok((await nomail('GET', '/account/security')).data.security.emailDelivery === false, 'settings know email is unavailable');

// --- Production + serverless + real Mailjet driver (to the Send API stand-in) ---
const P = 'http://localhost:4463/api', PB = 'http://localhost:4464/api';
const prod = client(P, 'http://localhost:4463');
prod.email = newEmail('prod');
r = await prod('POST', '/auth/register', { name: 'Prod', email: prod.email, password: PASSWORD });
const mjMessage = mailjet.messages.find((m) => m.to === prod.email);
ok(r.status === 201 && r.data.verification.sent === true, 'production registration sends through Mailjet');
ok(mjMessage && mjMessage.from === 'notes@example.org' && mjMessage.tag === 'verify-email' && mjMessage.text && mjMessage.html, 'Mailjet request: validated sender, text and HTML parts, CustomID');
r = await prod('POST', '/account/email/verify', { code: codeIn(mjMessage) });
ok(r.status === 200 && r.data.user.emailVerified, 'code delivered via Mailjet verifies the address');
await prod('POST', '/account/security/challenge', { action: 'mfa_enable', password: PASSWORD });
r = await prod('POST', '/account/mfa/enable', { code: codeIn(mailjet.messages.filter((m) => m.to === prod.email && m.tag === 'step-up').at(-1)) });
ok(r.status === 200 && r.data.recoveryCodes.length === 10, 'two-step sign-in turned on in production');
const pl = client(P, 'http://localhost:4463');
r = await pl('POST', '/auth/login', { email: prod.email, password: PASSWORD });
ok(r.data.mfaRequired && pl.lastSetCookies.some((s) => /^ns_mfa=/.test(s) && /Secure/i.test(s)), 'production pending-login cookie is Secure');
pl.base = PB;
r = await pl('POST', '/auth/mfa/verify', { code: codeIn(mailjet.messages.filter((m) => m.to === prod.email && m.tag === 'login').at(-1)) });
ok(r.status === 200 && pl.jar.ns_token, 'serverless: code verified on a different instance');
mailjet.refuse = true;
r = await prod('POST', '/account/security/challenge', { action: 'recovery_codes', password: PASSWORD });
ok(r.status === 503 && /couldn’t send/.test(r.data.error) && !/Mailjet|send-0003/.test(r.data.error), 'Mailjet refusing: a plain 503, no provider details');
const failedLogin = client(P, 'http://localhost:4463');
r = await failedLogin('POST', '/auth/login', { email: prod.email, password: PASSWORD });
ok(r.data.mfaRequired && r.data.emailSent === false, 'login with email down: told the code was not sent (recovery codes still work)');
mailjet.refuse = false;
await wait(200);
const logs = prodA.log + prodB.log;
const sentCodes = mailjet.messages.map(codeIn).filter(Boolean);
const leaked = sentCodes.filter((code) => logs.includes(code));
if (leaked.length) for (const code of leaked) { const i = logs.indexOf(code); console.log('LEAK CONTEXT:', JSON.stringify(logs.slice(Math.max(0, i - 120), i + 40))); }
ok(sentCodes.length >= 3 && !leaked.length, 'no code ever appears in production logs');
ok(/Mailjet did not accept the message/.test(logs), 'delivery failures are logged (without the code)');

// --- Account deletion removes everything security-related ---
await bob('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });
const leftovers = await Promise.all([prisma.authChallenge.count({ where: { userId: bob.id } }), prisma.recoveryCode.count({ where: { userId: bob.id } }), prisma.userSession.count({ where: { userId: bob.id } }), prisma.securityEvent.count({ where: { userId: bob.id } })]);
ok(leftovers.every((x) => x === 0), `account deletion removes challenges, codes, sessions and history (${leftovers})`);

for (const c of [alice, exp, lock, race, carol, nomail]) await c('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });
const daveAgain = client(A); await daveAgain('POST', '/auth/login', { email: daveNew, password: PASSWORD }); await daveAgain('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });
const prodAgain = client(P, 'http://localhost:4463'); prodAgain.jar.ns_token = pl.jar.ns_token; await prodAgain('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });

for (const c of children) c.kill();
mjServer.close();
await storageFake.close();
await prisma.$disconnect();
fs.rmSync(outbox, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

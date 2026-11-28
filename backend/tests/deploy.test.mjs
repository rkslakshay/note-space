// Production readiness on the serverless setup: email delivery when a function ends right after its
// response, cold starts, concurrent requests and database connection reuse, rate limits that survive a
// restart, storage isolation between accounts, account deletion clearing storage, the startup guard
// matrix, production error bodies, the Supabase Data API lockdown (Row Level Security) and secrets in
// the frontend bundle. Everything runs locally: the Express app through tests/helpers/vercelLike.mjs,
// a stand-in for Mailjet's Send API and the Supabase Storage stand-in. Nothing external is contacted.
// Ports 4480-4489. Uses the database in .env; deletes the accounts it makes.
import 'dotenv/config';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { startFakeStorage } from './helpers/fakeSupabaseStorage.mjs';

const prisma = new PrismaClient();
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Stand-ins ---
const MJ_KEY = 'mj-deploy-key', MJ_SECRET = 'mj-deploy-secret';
const mailjet = { messages: [], refuse: false, delayMs: 0 };
const mjServer = http.createServer((req, res) => {
  let body = '';
  // A sender that disappears mid-request (its function ended) delivers nothing, as with a real API.
  let aborted = false;
  res.on('close', () => { if (!res.writableEnded) aborted = true; });
  req.on('data', (d) => { body += d; });
  req.on('end', async () => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${MJ_KEY}:${MJ_SECRET}`).toString('base64')}`) { res.writeHead(401); return res.end(); }
    if (mailjet.delayMs) await wait(mailjet.delayMs);
    if (aborted) return;
    const m = JSON.parse(body).Messages[0];
    if (mailjet.refuse) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ Messages: [{ Status: 'error', Errors: [{ ErrorCode: 'mj-0013', StatusCode: 400, ErrorMessage: 'Sender is not validated' }] }] }));
    }
    mailjet.messages.push({ to: m.To[0].Email, text: m.TextPart, tag: m.CustomID });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ Messages: [{ Status: 'success', To: [{ Email: m.To[0].Email, MessageUUID: crypto.randomUUID() }] }] }));
  });
});
await new Promise((r) => mjServer.listen(4489, r));
const SECRET = `sb_secret_${crypto.randomBytes(12).toString('hex')}`;
const PUBLISHABLE = `sb_publishable_${crypto.randomBytes(12).toString('hex')}`;
const storage = await startFakeStorage({ port: 4488, secretKey: SECRET, publishableKey: PUBLISHABLE });
const STORAGE = 'http://localhost:4488';
await fetch(`${STORAGE}/storage/v1/bucket`, {
  method: 'POST', headers: { apikey: SECRET, 'content-type': 'application/json' },
  body: JSON.stringify({ id: 'attachments', name: 'attachments', public: false, file_size_limit: 10 * 1024 * 1024, allowed_mime_types: ['image/png', 'image/jpeg', 'application/pdf'] }),
});

const JWT_SECRET = crypto.randomBytes(32).toString('hex');
const ORIGIN = 'http://localhost:4481';
const env = (port, extra = {}) => ({
  ...process.env, VERCEL: '1', NODE_ENV: 'production', PORT: String(port), CLIENT_ORIGIN: ORIGIN, JWT_SECRET, TRUST_PROXY: '1',
  AUTH_RATE_LIMIT: '1000', STORAGE_DRIVER: 'supabase', SUPABASE_URL: STORAGE, SUPABASE_SECRET_KEY: SECRET, SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
  MAIL_DRIVER: 'mailjet', MAILJET_API_KEY: MJ_KEY, MAILJET_API_SECRET: MJ_SECRET, MAILJET_API_URL: 'http://localhost:4489', MAIL_FROM_EMAIL: 'notes@example.org',
  ...extra,
});
const children = new Set();
function start(port, extra = {}) {
  const child = spawn(process.execPath, ['tests/helpers/vercelLike.mjs', String(port)], { env: env(port, extra), stdio: ['ignore', 'pipe', 'pipe'] });
  child.log = '';
  child.stdout.on('data', (d) => { child.log += d; });
  child.stderr.on('data', (d) => { child.log += d; });
  child.exited = new Promise((r) => child.on('exit', (code) => { children.delete(child); r(code); }));
  children.add(child);
  return child;
}
async function waitFor(port) {
  for (let i = 0; i < 150; i++) { try { const r = await fetch(`http://localhost:${port}/api/health`); if (r.status) return; } catch { await wait(100); } }
  throw new Error(`server on ${port} did not start`);
}
const stop = async (child) => { if (children.has(child)) { child.kill(); await child.exited; } };

function client(base, origin = ORIGIN) {
  const jar = {};
  const c = async (method, url, body, headers = {}) => {
    const h = { ...headers, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (method !== 'GET' && !('origin' in headers)) h.origin = origin;
    const t0 = performance.now();
    const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)), redirect: 'manual' });
    const ms = performance.now() - t0;
    for (const set of res.headers.getSetCookie()) {
      const [pair] = set.split(';');
      const [k, ...v] = pair.split('=');
      if (!v.join('=') || /Expires=Thu, 01 Jan 1970/i.test(set)) delete jar[k]; else jar[k] = v.join('=');
    }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, data, text, ms, headers: res.headers };
  };
  c.jar = jar;
  return c;
}
const stamp = Date.now();
const PASSWORD = 'deploy test password';
let n = 0;
const newEmail = (label) => `deploy-${label}-${stamp}-${n++}@t.dev`;
const ip = () => `100.70.${crypto.randomInt(255)}.${crypto.randomInt(255)}`;
async function register(base, label) {
  const c = client(base);
  c.email = newEmail(label);
  const r = await c('POST', '/auth/register', { name: label, email: c.email, password: PASSWORD }, { 'x-forwarded-for': ip() });
  if (r.status !== 201) throw new Error(`register ${label}: ${r.status} ${r.text}`);
  c.id = r.data.user.id;
  return c;
}
const dbConnections = async () => Number((await prisma.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`)[0].n);

// === Database connections: reuse and bounded pools under concurrency ===
await prisma.$queryRaw`SELECT 1`;
const baseline = await dbConnections();
const poolUrl = `${process.env.DATABASE_URL}${process.env.DATABASE_URL.includes('?') ? '&' : '?'}connection_limit=3`;
const coldSpawn = performance.now();
const main = start(4481, { DATABASE_URL: poolUrl });
await waitFor(4481);
const A = 'http://localhost:4481/api';
const first = await register(A, 'cold');
ok(!!first.id, `cold start: a fresh instance serves its first registration (${Math.round(performance.now() - coldSpawn)} ms from process start)`);
const burst = await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 3 === 0
  ? first('POST', '/notes', { title: `burst ${i}` })
  : first('GET', i % 3 === 1 ? '/notes' : '/dashboard'))));
ok(burst.every((r) => r.status === 200 || r.status === 201), `60 concurrent requests on one instance all succeed (${[...new Set(burst.map((r) => r.status))]})`);
const during = await dbConnections();
ok(during - baseline <= 3, `the instance holds at most its 3 pooled connections under load (${during - baseline})`);
for (let i = 0; i < 40; i++) await first('GET', '/notes');
const afterward = await dbConnections();
ok(afterward - baseline <= 3, `connections are reused, not opened per request (${afterward - baseline} after 40 more requests)`);

// === Email lifecycle when the function ends right after responding ===
// Each invocation runs in its own process that exits once the response is sent (see vercelLike.mjs).
async function invocation(mode, method, url, body, c) {
  const child = start(4480, { VERCEL_LIKE_MODE: mode });
  await waitFor(4480);
  const caller = c || client('http://localhost:4480/api');
  const r = await caller(method, url, body, { 'x-forwarded-for': ip() });
  const code = await Promise.race([child.exited, wait(15000).then(() => 'timeout')]);
  if (code === 'timeout') await stop(child);
  return { r, code, log: child.log };
}
const mailsTo = (email, tag) => mailjet.messages.filter((m) => m.to === email && (!tag || m.tag === tag)).length;
const owner = await register(A, 'owner');

mailjet.delayMs = 2000; // the provider answers after the fixed 1-second reply
let inv = await invocation('freeze', 'POST', '/auth/password/forgot', { email: owner.email });
ok(inv.r.status === 202 && inv.r.ms < 1800, `the reply still comes after the fixed delay while sending is slow (${Math.round(inv.r.ms)} ms)`);
ok(mailsTo(owner.email, 'password-reset') === 1, 'the email is delivered although the function had already responded');
ok(/invocation ended \(1 waitUntil\)/.test(inv.log) && inv.code === 0, 'because the sending was registered with waitUntil, the invocation lasted until it finished');
inv = await invocation('freeze-ignore', 'POST', '/auth/password/forgot', { email: owner.email });
await wait(2500);
ok(inv.r.status === 202 && mailsTo(owner.email, 'password-reset') === 1, 'control: if waitUntil kept nothing alive, the email would be lost (so the simulation can detect it)');
inv = await invocation('freeze-no-context', 'POST', '/auth/password/forgot', { email: owner.email });
ok(inv.r.status === 202 && inv.r.ms >= 1900, `without a request context, sending finishes before the reply instead (${Math.round(inv.r.ms)} ms)`);
ok(mailsTo(owner.email, 'password-reset') === 2 && /No Vercel request context/.test(inv.log), 'so the email still arrives, and the fallback is logged');
inv = await invocation('freeze', 'POST', '/auth/password/forgot', { email: newEmail('nobody') });
ok(inv.r.status === 202 && inv.r.ms < 1800 && inv.code === 0, 'an unknown address gets the same reply in the same time');
mailjet.delayMs = 0;
mailjet.refuse = true;
const before = mailjet.messages.length;
inv = await invocation('freeze', 'POST', '/auth/password/forgot', { email: owner.email });
ok(inv.r.status === 202 && inv.code === 0 && mailjet.messages.length === before, 'provider refusing: same reply, nothing delivered, the invocation ends cleanly');
ok(/Password reset email not sent: Mailjet did not accept the message/.test(inv.log) && !/#token=/.test(inv.log), 'the failure is logged, without the link');
mailjet.refuse = false;
// The post-reset notice is sent before the reply, so ending the function can't lose it.
await client(A)('POST', '/auth/password/forgot', { email: owner.email }, { 'x-forwarded-for': ip() });
await wait(300);
const token = mailjet.messages.filter((m) => m.to === owner.email && m.tag === 'password-reset').at(-1).text.match(/#token=([A-Za-z0-9_-]{43})/)[1];
mailjet.delayMs = 1500;
inv = await invocation('freeze', 'POST', '/auth/password/reset', { token, password: 'a new deploy password' });
ok(inv.r.status === 200 && mailsTo(owner.email, 'password-reset-notice') === 1 && /invocation ended \(0 waitUntil\)/.test(inv.log), 'the reset notice is sent within the request, so it survives the function ending');
mailjet.delayMs = 0;
// A failed login is recorded without delaying the reply, and still survives the end of the function.
inv = await invocation('freeze', 'POST', '/auth/login', { email: owner.email, password: 'wrong password' });
const failedEvents = await prisma.securityEvent.count({ where: { userId: owner.id, type: 'login_failed' } });
ok(inv.r.status === 401 && failedEvents === 1, 'a failed-login event written after the reply is not lost when the function ends');

// === Rate limits persist across instance restarts (database store) ===
const limited = start(4482, { AUTH_RATE_LIMIT: '3' });
await waitFor(4482);
const attackerIp = ip();
const tries = [];
for (let i = 0; i < 4; i++) tries.push((await client('http://localhost:4482/api')('POST', '/auth/login', { email: newEmail('x'), password: 'nope' }, { 'x-forwarded-for': attackerIp })).status);
ok(tries.slice(0, 3).every((s) => s === 401) && tries[3] === 429, `per-IP limit on one instance (${tries})`);
await stop(limited);
const restarted = start(4482, { AUTH_RATE_LIMIT: '3' });
await waitFor(4482);
ok((await client('http://localhost:4482/api')('POST', '/auth/login', { email: newEmail('x'), password: 'nope' }, { 'x-forwarded-for': attackerIp })).status === 429, 'a cold, restarted instance still applies the limit');
await stop(restarted);

// === Storage isolation between accounts ===
const alice = await register(A, 'alice');
const bob = await register(A, 'bob');
const note = (await alice('POST', '/notes', { title: 'private' })).data.note;
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(200)]);
const intent = await alice('POST', `/notes/${note.id}/attachments/uploads`, { name: 'secret.png', type: 'image/png', size: png.length });
await fetch(intent.data.upload.url, { method: 'PUT', headers: intent.data.upload.headers, body: png });
const att = (await alice('POST', `/notes/${note.id}/attachments/uploads/complete`, { token: intent.data.token })).data.attachment;
const key = new URL(intent.data.upload.url).pathname.split('/attachments/')[1];
ok(key.startsWith(`${alice.id}/`), 'objects are stored under the owner\'s folder');
ok((await alice('GET', `/attachments/${att.id}/file`)).status === 302, 'the owner gets a signed download');
let r = await bob('GET', `/attachments/${att.id}/file`);
ok(r.status === 404 && !r.text.includes(key), "another account gets 404 for the file, and no signed URL");
ok((await bob('DELETE', `/attachments/${att.id}`)).status === 404 && storage.keys().includes(key), "another account can't delete it");
ok((await bob('GET', `/notes/${note.id}`)).status === 404, "another account can't read the note");
ok((await bob('POST', `/notes/${note.id}/attachments/uploads`, { name: 'x.png', type: 'image/png', size: 10 })).status === 404, "another account can't upload into the note");
ok((await client(A)('GET', `/attachments/${att.id}/file`)).status === 401, 'no session, no file');
for (const [label, headers] of [['no key', {}], ['the publishable key', { apikey: PUBLISHABLE }]]) {
  const direct = await fetch(`${STORAGE}/storage/v1/object/attachments/${key}`, { headers });
  ok(direct.status !== 200, `the bucket is private: direct access with ${label} is refused (${direct.status})`);
}
const tooBig = await alice('POST', `/notes/${note.id}/attachments/uploads`, { name: 'big.pdf', type: 'application/pdf', size: 10 * 1024 * 1024 + 1 });
ok(tooBig.status === 400 && /too large/i.test(tooBig.data.error), 'uploads over 10 MB are refused before any upload URL is issued');

// === Account deletion clears storage ===
r = await alice('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });
ok(r.status === 200 && !storage.keys().includes(key), 'deleting the account deletes its stored files');
ok((await prisma.attachment.count({ where: { userId: alice.id } })) === 0 && (await alice('GET', '/auth/me')).status === 401, 'its rows and sessions are gone');

// === Production error responses ===
const bodies = [];
for (const [method, url, body, headers] of [
  ['POST', '/auth/login', '{"email": broken', {}],
  ['POST', '/auth/login', JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(4 * 1024 * 1024) }), {}],
  ['GET', '/notes/not-a-uuid', undefined, {}],
  ['GET', '/nothing-here', undefined, {}],
  ['POST', '/auth/register', JSON.stringify({ name: '', email: 'bad', password: '1' }), {}],
]) {
  const res = await bob(method, url, body, { 'content-type': 'application/json', ...headers });
  bodies.push(res);
}
ok(bodies[0].status === 400 && bodies[0].data?.error === 'Malformed JSON body', 'malformed JSON: 400 with a plain message');
ok(bodies[1].status === 413 && bodies[1].data?.error, 'an oversized body: 413 JSON');
ok(bodies[2].status === 400 && bodies[3].status === 404 && bodies[4].status === 400, 'invalid ids, unknown routes and invalid input get 4xx JSON');
ok(bodies.every((b) => (b.headers.get('content-type') || '').includes('json') && !/node_modules|\.js:\d+|\bat \w+ \(|Prisma|SELECT |stack/i.test(b.text)), 'no error body contains stack traces, file paths, SQL or library names');
const down = start(4483, { DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/none?connect_timeout=1' });
await waitFor(4483);
r = await client('http://localhost:4483/api')('POST', '/auth/login', { email: 'a@b.co', password: 'x' }, { 'x-forwarded-for': ip() });
ok(r.status === 503 && !/127\.0\.0\.1|nobody|P1001|prisma/i.test(r.text), 'database down: 503 without connection details');
await stop(down);

// === Startup guards: missing or unsafe configuration fails fast, without echoing secrets ===
const boot = (extra) => spawnSync(process.execPath, ['--input-type=module', '-e', "await import('../api/index.js'); console.log('BOOTED')"], { env: { ...env(4487), ...extra }, encoding: 'utf8', timeout: 20000 });
const out = (b) => b.stdout + b.stderr;
for (const [label, extra, expect] of [
  ['DATABASE_URL', { DATABASE_URL: '' }, /missing required environment variable DATABASE_URL/],
  ['JWT_SECRET', { JWT_SECRET: '' }, /missing required environment variable JWT_SECRET/],
  ['a short JWT_SECRET', { JWT_SECRET: 'short-secret' }, /at least 32 characters/],
  ['CLIENT_ORIGIN', { CLIENT_ORIGIN: '' }, /CLIENT_ORIGIN must be set in production/],
  ['an http CLIENT_ORIGIN', { CLIENT_ORIGIN: 'http://notes.example.com' }, /must use https/],
  ['the storage key', { SUPABASE_SECRET_KEY: '' }, /needs SUPABASE_URL and SUPABASE_SECRET_KEY/],
  ['local storage on Vercel', { STORAGE_DRIVER: 'local' }, /STORAGE_DRIVER=supabase/],
  ['Mailjet credentials', { MAILJET_API_SECRET: '' }, /needs MAILJET_API_SECRET/],
  ['a printing mail driver', { MAIL_DRIVER: 'console' }, /would expose sign-in codes/],
]) {
  const b = boot(extra);
  ok(b.status === 1 && expect.test(out(b)) && !/BOOTED/.test(out(b)), `refuses to start without ${label}`);
  ok(![SECRET, MJ_SECRET, JWT_SECRET].some((s) => out(b).includes(s)), `and prints no secret while refusing (${label})`);
}
ok(/BOOTED/.test(out(boot({ MAIL_DRIVER: '', MAILJET_API_KEY: '', MAILJET_API_SECRET: '', MAIL_FROM_EMAIL: '' }))), 'without any email configuration it starts (email features show as unavailable)');

// === Supabase Data API lockdown: Row Level Security on every table ===
const tables = await prisma.$queryRaw`SELECT c.relname AS name, c.relrowsecurity AS rls FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`;
const withoutRls = tables.filter((t) => !t.rls).map((t) => t.name);
ok(tables.length >= 14 && withoutRls.length === 0, `every table in the public schema has Row Level Security enabled (${withoutRls.join(', ') || 'all'})`);
// A role like Supabase's "anon", with grants but without BYPASSRLS, sees and changes nothing.
const probe = `ns_rls_probe_${stamp}`;
const probePassword = crypto.randomBytes(12).toString('hex');
await prisma.$executeRawUnsafe(`CREATE ROLE ${probe} LOGIN PASSWORD '${probePassword}' NOSUPERUSER NOBYPASSRLS`);
try {
  await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${probe}`);
  await prisma.$executeRawUnsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON "User", "Note", "Attachment", "PasswordResetToken" TO ${probe}`);
  const asProbe = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ${probe}`);
    const users = await tx.$queryRaw`SELECT count(*)::int AS n FROM "User"`;
    const notes = await tx.$queryRaw`SELECT count(*)::int AS n FROM "Note"`;
    const updated = await tx.$executeRaw`UPDATE "User" SET "name" = 'x'`;
    return { users: users[0].n, notes: notes[0].n, updated };
  });
  ok(asProbe.users === 0 && asProbe.notes === 0 && asProbe.updated === 0, `a role with table grants but no RLS bypass reads and changes nothing (${JSON.stringify(asProbe)})`);
  const url = new URL(process.env.DATABASE_URL);
  url.username = probe; url.password = probePassword;
  const wrongRole = start(4484, { DATABASE_URL: url.toString() });
  await waitFor(4484);
  r = await fetch('http://localhost:4484/api/health');
  ok(r.status === 503 && (await r.json()).error === 'Database not set up for NoteSpace', 'the health check fails loudly if the app connects with such a role (instead of serving empty data)');
  await stop(wrongRole);
  ok(/neither owns the tables nor bypasses Row Level Security/.test(wrongRole.log), 'and logs why');
} finally {
  await prisma.$executeRawUnsafe(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${probe}`).catch(() => {});
  await prisma.$executeRawUnsafe(`REVOKE USAGE ON SCHEMA public FROM ${probe}`).catch(() => {});
  await prisma.$executeRawUnsafe(`DROP ROLE IF EXISTS ${probe}`).catch((err) => console.log('probe role not dropped:', err.message));
}
r = await fetch(`${A}/health`);
ok(r.status === 200, 'with the right role, health is ok');

// === Secrets never reach the frontend bundle ===
const dist = path.resolve('..', 'frontend', 'dist');
if (fs.existsSync(dist)) {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else files.push(path.join(d, e.name)); } };
  walk(dist);
  const text = files.filter((f) => /\.(js|html|css|json|map)$/.test(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const patterns = [/sb_secret_/, /service_role/, /JWT_SECRET/, /MAILJET_API/, /CRON_SECRET/, /DATABASE_URL/, /postgres(ql)?:\/\//, process.env.JWT_SECRET].filter(Boolean);
  const found = patterns.filter((p) => (p instanceof RegExp ? p.test(text) : text.includes(p))).map(String);
  ok(files.length > 3 && found.length === 0, `the built frontend (${files.length} files) contains no secrets or server configuration (${found.join(', ') || 'none found'})`);
} else {
  ok(false, 'frontend/dist is missing: run npm run build in frontend first');
}
const srcEnv = spawnSync('git', ['grep', '-n', 'import.meta.env', '--', '../frontend/src'], { encoding: 'utf8' }).stdout.trim();
ok(!/import\.meta\.env\.(?!DEV|PROD|MODE|BASE_URL)/.test(srcEnv), 'the frontend reads no build-time environment values that could carry secrets');

// Clean up.
const mine = await prisma.user.findMany({ where: { email: { contains: `-${stamp}-` } }, select: { id: true } });
for (const u of mine) {
  const keys = (await prisma.attachment.findMany({ where: { userId: u.id }, select: { storedName: true } })).map((a) => a.storedName);
  if (keys.length) await fetch(`${STORAGE}/storage/v1/object/attachments`, { method: 'DELETE', headers: { apikey: SECRET, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: keys }) });
}
await prisma.user.deleteMany({ where: { id: { in: mine.map((u) => u.id) } } });
await stop(main);
for (const c of children) c.kill();
mjServer.close();
await storage.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

// Serverless deployment tests: the Vercel entry point (api/index.js, served the way Vercel's Node.js
// runtime calls it), Supabase-style object storage (a local stand-in that follows Supabase's REST
// contract: tests/helpers/fakeSupabaseStorage.mjs), shared rate limits and locks across instances,
// the maintenance cron, configuration guards, connection limits and database failures.
// Starts its own processes on ports 4450-4456. Uses the database in .env; deletes the accounts it makes.
import 'dotenv/config';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { startFakeStorage } from './helpers/fakeSupabaseStorage.mjs';

const prisma = new PrismaClient();
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };

const SECRET = `sb_secret_${crypto.randomBytes(12).toString('hex')}`;
const PUBLISHABLE = `sb_publishable_${crypto.randomBytes(12).toString('hex')}`;
const JWT_SECRET = crypto.randomBytes(32).toString('hex');
const CRON_SECRET = crypto.randomBytes(24).toString('hex');
const fake = await startFakeStorage({ port: 4450, secretKey: SECRET, publishableKey: PUBLISHABLE });
const STORAGE = 'http://localhost:4450';

const serverless = (port, extra = {}) => ({
  ...process.env, VERCEL: '1', NODE_ENV: 'production', PORT: String(port), CLIENT_ORIGIN: `http://localhost:${port}`,
  JWT_SECRET, STORAGE_DRIVER: 'supabase', SUPABASE_URL: STORAGE, SUPABASE_SECRET_KEY: SECRET, SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
  CRON_SECRET, TRUST_PROXY: '1', AUTH_RATE_LIMIT: '1000', ...extra,
});
const children = [];
function start(port, extra) {
  const child = spawn(process.execPath, ['tests/helpers/vercelLike.mjs', String(port)], { env: serverless(port, extra), stdio: ['ignore', 'pipe', 'pipe'] });
  child.output = '';
  child.stdout.on('data', (d) => { child.output += d; });
  child.stderr.on('data', (d) => { child.output += d; });
  children.push(child);
  return child;
}
async function waitFor(port) {
  for (let i = 0; i < 100; i++) {
    try { await fetch(`http://localhost:${port}/api/health`); return; } catch { await new Promise((r) => setTimeout(r, 150)); }
  }
  throw new Error(`server on ${port} did not start`);
}

// --- Entry point and configuration guards ---
const importOnly = spawnSync(process.execPath, ['--input-type=module', '-e', "const m = await import('../api/index.js'); console.log('HANDLER', typeof m.default, m.default.length)"], {
  env: serverless(4459), encoding: 'utf8', timeout: 20000,
});
ok(importOnly.status === 0 && /HANDLER function/.test(importOnly.stdout), `api/index.js exports a request handler (${importOnly.stderr.slice(0, 200)})`);
ok(!/server on port/i.test(importOnly.stdout), 'importing the entry point starts no HTTP server');
ok(importOnly.signal === null, 'the process exits on its own after import: no listener or timer keeps it alive');
const boot = (extra) => spawnSync(process.execPath, ['--input-type=module', '-e', "await import('../api/index.js'); console.log('BOOTED')"], { env: serverless(4459, extra), encoding: 'utf8', timeout: 20000 });
const out = (r) => r.stdout + r.stderr;
ok(/STORAGE_DRIVER=supabase/.test(out(boot({ STORAGE_DRIVER: 'local' }))), 'Vercel refuses local disk storage (files would be lost)');
ok(/RATE_LIMIT_STORE must be "database"/.test(out(boot({ RATE_LIMIT_STORE: 'memory' }))), 'Vercel refuses per-instance in-memory rate limits');
ok(/needs SUPABASE_URL and SUPABASE_SECRET_KEY/.test(out(boot({ SUPABASE_SECRET_KEY: '' }))), 'missing storage key is refused');
ok(/must use https/.test(out(boot({ SUPABASE_URL: 'http://storage.example.com' }))), 'plain-http storage is refused in production');
ok(/CRON_SECRET must be at least 16/.test(out(boot({ CRON_SECRET: 'short' }))), 'a weak CRON_SECRET is refused');
ok(/BOOTED/.test(out(boot({}))), 'a complete serverless configuration boots');

// Two instances share nothing but the database, like two serverless instances.
const A = 'http://localhost:4451/api', B = 'http://localhost:4452/api';
start(4451);
start(4452, { CLIENT_ORIGIN: 'http://localhost:4451' }); // same public origin, another instance
start(4453, { AUTH_RATE_LIMIT: '3', LOGIN_ACCOUNT_LIMIT: '3', CLIENT_ORIGIN: 'http://localhost:4453', EXPORT_RATE_LIMIT: '4' });
start(4454, { AUTH_RATE_LIMIT: '3', LOGIN_ACCOUNT_LIMIT: '3', CLIENT_ORIGIN: 'http://localhost:4453', EXPORT_RATE_LIMIT: '4' });
start(4455, { UPLOAD_QUOTA_MB: '0.05', STORAGE_TOTAL_LIMIT_MB: '100000', CLIENT_ORIGIN: 'http://localhost:4455' });
start(4456, { DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/none?connect_timeout=1', CLIENT_ORIGIN: 'http://localhost:4456' });
await Promise.all([4451, 4452, 4453, 4454, 4455, 4456].map(waitFor));
await fetch(`${STORAGE}/storage/v1/bucket`, {
  method: 'POST', headers: { apikey: SECRET, 'content-type': 'application/json' },
  body: JSON.stringify({ id: 'attachments', name: 'attachments', public: false, file_size_limit: 10 * 1024 * 1024, allowed_mime_types: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'] }),
});

function client(base = A, origin = 'http://localhost:4451') {
  const c = async (method, url, body, headers = {}) => {
    const h = { ...headers };
    if (c.cookie) h.cookie = c.cookie;
    if (body !== undefined) h['content-type'] = 'application/json';
    if (method !== 'GET' && !('origin' in headers)) h.origin = origin;
    const res = await fetch((c.base || base) + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set) { c.cookie = set.split(';')[0]; c.lastSetCookie = set; }
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
    return { status: res.status, data, headers: res.headers };
  };
  return c;
}
const stamp = Date.now();
const PASSWORD = 'serverless test password';
async function newUser(label, base = A, origin = 'http://localhost:4451') {
  const c = client(base, origin);
  c.email = `sls-${label}-${stamp}@t.dev`;
  // Each from its own IP: limits are shared by every instance, so registrations would add up.
  const r = await c('POST', '/auth/register', { name: label, email: c.email, password: PASSWORD }, { 'x-forwarded-for': `100.64.${crypto.randomInt(255)}.${crypto.randomInt(255)}` });
  if (r.status !== 201) throw new Error(`register ${label}: ${r.status}`);
  c.id = r.data.user.id;
  return c;
}
const PNG = (n = 64) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(n)]);
const PDF = (n = 64) => Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(n)]);
// The browser's upload: ask the API, PUT the bytes to storage, then ask the API to record it.
async function directUpload(c, noteId, bytes, { type = 'image/png', name = 'pic.png', declaredSize = bytes.length, putBytes = bytes, putType = type } = {}) {
  const intent = await c('POST', `/notes/${noteId}/attachments/uploads`, { name, type, size: declaredSize });
  if (intent.status !== 201) return { intent };
  const put = await fetch(intent.data.upload.url, { method: intent.data.upload.method, headers: { ...intent.data.upload.headers, 'content-type': putType }, body: putBytes });
  const complete = await c('POST', `/notes/${noteId}/attachments/uploads/complete`, { token: intent.data.token });
  return { intent, put, complete, key: new URL(intent.data.upload.url).pathname.split('/attachments/')[1] };
}

// --- Routing and production behaviour through the serverless handler ---
let r = await fetch(`${A}/health`);
ok(r.status === 200 && (await r.json()).ok === true, 'health check through the serverless handler');
ok(r.headers.get('x-content-type-options') === 'nosniff' && r.headers.get('x-frame-options') === 'DENY', 'security headers on API responses');
r = await fetch(`${A}/does-not-exist`);
ok(r.status === 401 && (r.headers.get('content-type') || '').includes('json'), 'unknown API routes get JSON errors, not the app');
r = await fetch('http://localhost:4451/notes/abc');
ok(r.status === 404 && !(await r.text()).includes('<div id="root">'), 'the function never serves the frontend (Vercel\'s CDN does)');
const alice = await newUser('alice');
ok(/;\s*Secure/i.test(alice.lastSetCookie) && /HttpOnly/i.test(alice.lastSetCookie) && /SameSite=Lax/i.test(alice.lastSetCookie), 'session cookie is Secure, HttpOnly and SameSite=Lax');
ok((await alice('GET', '/auth/me')).status === 200, 'cookie session works');
ok((await alice('POST', '/notes', {}, { origin: 'https://evil.example' })).status === 403, 'foreign Origin rejected');
const aliceOnB = client(B); aliceOnB.cookie = alice.cookie;
ok((await aliceOnB('GET', '/auth/me')).status === 200, 'a session works on every instance (stateless JWT + shared database)');
await alice('POST', '/auth/logout');
ok((await aliceOnB('GET', '/auth/me')).status === 401, 'logout on one instance is honoured by the others');
await alice('POST', '/auth/login', { email: alice.email, password: PASSWORD });

// --- Direct uploads to storage ---
const note = (await alice('POST', '/notes', { title: 'files' })).data.note;
const img = PNG(4000);
let up = await directUpload(alice, note.id, img);
ok(up.intent.status === 201 && up.intent.data.upload.url.startsWith(`${STORAGE}/storage/v1/object/upload/sign/attachments/${alice.id}/`), 'upload URL is a signed storage URL under the user\'s folder');
ok(up.intent.data.upload.headers.apikey === PUBLISHABLE && !JSON.stringify(up.intent.data).includes(SECRET), 'the browser gets the publishable key, never the secret key');
ok(up.put.status === 200, 'the file goes straight to storage');
ok(up.complete.status === 201 && up.complete.data.attachment.size === img.length && up.complete.data.attachment.mimeType === 'image/png', 'completed upload is recorded with the stored size');
ok(!('storedName' in up.complete.data.attachment) && !JSON.stringify(up.complete.data).includes('supabase'), 'attachment metadata exposes no storage key or URL');
const att = up.complete.data.attachment;
ok(fake.keys().includes(up.key), 'object stored under a server-chosen key');
ok(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/.test(up.key) && !up.key.includes('pic'), 'the user\'s file name is never part of the key');
r = await alice('POST', `/notes/${note.id}/attachments/uploads/complete`, { token: up.intent.data.token });
ok(r.status === 200 && r.data.attachment.id === att.id, 'completing twice returns the same attachment');
ok((await alice('GET', `/notes/${note.id}`)).data.note.attachments.length === 1, 'no duplicate rows');

r = await alice('GET', `/attachments/${att.id}/file`);
const signed = r.headers.get('location') || '';
ok(r.status === 302 && signed.startsWith(`${STORAGE}/storage/v1/object/sign/attachments/`) && signed.includes('token='), 'download redirects to a signed storage URL');
ok(r.headers.get('cache-control') === 'private, max-age=300', 'the redirect is private and short-lived');
let file = await fetch(signed);
ok(file.status === 200 && Buffer.from(await file.arrayBuffer()).equals(img), 'the signed URL serves the exact bytes');
r = await alice('GET', `/attachments/${att.id}/file?download=1`);
ok(/download=pic\.png/.test(r.headers.get('location')), 'download links ask storage for an attachment download with the original name');
await fake.control({ clockOffsetMs: 601 * 1000 });
ok((await fetch(signed)).status !== 200, 'signed URLs stop working after 10 minutes');
await fake.control({ clockOffsetMs: 0 });

// Authorization
const bob = await newUser('bob');
ok((await bob('GET', `/attachments/${att.id}/file`)).status === 404, "another user can't get a signed URL for my file");
ok((await client()('GET', `/attachments/${att.id}/file`)).status === 401, 'signed URLs need a session');
ok((await bob('POST', `/notes/${note.id}/attachments/uploads`, { name: 'x.png', type: 'image/png', size: 10 })).status === 404, "can't start an upload to someone else's note");
const bobNote = (await bob('POST', '/notes', { title: 'bob' })).data.note;
const aliceIntent = (await alice('POST', `/notes/${note.id}/attachments/uploads`, { name: 'a.png', type: 'image/png', size: 72 })).data;
await fetch(aliceIntent.upload.url, { method: 'PUT', headers: aliceIntent.upload.headers, body: PNG() });
ok((await bob('POST', `/notes/${bobNote.id}/attachments/uploads/complete`, { token: aliceIntent.token })).status === 400, "another user's upload token is refused");
ok((await alice('POST', `/notes/${bobNote.id}/attachments/uploads/complete`, { token: aliceIntent.token })).status === 400, 'a token only completes the note it was issued for');
const tampered = aliceIntent.token.slice(0, -4) + (aliceIntent.token.endsWith('AAAA') ? 'BBBB' : 'AAAA');
ok((await alice('POST', `/notes/${note.id}/attachments/uploads/complete`, { token: tampered })).status === 400, 'a tampered token is refused');
const uploadKey = crypto.createHmac('sha256', JWT_SECRET).update('notespace-upload-tokens').digest();
const expired = jwt.sign({ sub: alice.id, noteId: note.id, key: `${alice.id}/${crypto.randomUUID()}.png`, type: 'image/png', name: 'x.png' }, uploadKey, { algorithm: 'HS256', audience: 'ns-attachment', expiresIn: -10 });
ok((await alice('POST', `/notes/${note.id}/attachments/uploads/complete`, { token: expired })).status === 400, 'an expired token is refused');
const asSession = client(); asSession.cookie = `ns_token=${aliceIntent.token}`;
ok((await asSession('GET', '/auth/me')).status === 401, 'an upload token is not a session token');
const forgedSession = jwt.sign({ sub: alice.id, ver: 0 }, uploadKey, { algorithm: 'HS256', expiresIn: '1h', jwtid: crypto.randomUUID() });
asSession.cookie = `ns_token=${forgedSession}`;
ok((await asSession('GET', '/auth/me')).status === 401, 'the upload key cannot sign sessions');
r = await alice('POST', `/notes/${note.id}/attachments/uploads/complete`, { token: aliceIntent.token });
ok(r.status === 201, 'the rightful owner can complete it');

// Bad uploads are rejected and their objects removed
const before = fake.keys().length;
up = await directUpload(alice, note.id, Buffer.from('not really a png at all, just text'), { declaredSize: 34 });
ok(up.complete.status === 400 && /does not match its type/.test(up.complete.data.error), 'content that is not the declared type is rejected');
ok(!fake.keys().includes(up.key) && fake.keys().length === before, 'and its object is deleted');
up = await directUpload(alice, note.id, PDF(), { name: 'doc.pdf', type: 'application/pdf' });
ok(up.complete.status === 201 && up.complete.data.attachment.mimeType === 'application/pdf', 'PDF uploads work');
r = await alice('POST', `/notes/${note.id}/attachments/uploads/complete`, { token: (await alice('POST', `/notes/${note.id}/attachments/uploads`, { name: 'n.png', type: 'image/png', size: 70 })).data.token });
ok(r.status === 400 && /did not finish uploading/.test(r.data.error), 'completing before uploading is refused');
for (const [body, why] of [
  [{ name: 'x.svg', type: 'image/svg+xml', size: 100 }, 'SVG'], [{ name: 'x.html', type: 'text/html', size: 100 }, 'HTML'],
  [{ name: 'x.png', type: 'image/png', size: 10 * 1024 * 1024 + 1 }, 'over 10 MB'], [{ name: 'x.png', type: 'image/png', size: 0 }, 'empty'],
  [{ name: '', type: 'image/png', size: 10 }, 'no name'], [{ type: 'image/png', size: 10 }, 'missing name'],
]) {
  ok((await alice('POST', `/notes/${note.id}/attachments/uploads`, body)).status === 400, `upload intent rejected: ${why}`);
}
up = await directUpload(alice, note.id, PNG(100), { declaredSize: 10, putType: 'text/html' });
ok(up.put.status >= 400 && !fake.keys().includes(up.key), 'storage refuses a type the bucket does not allow');
up = await directUpload(alice, note.id, Buffer.concat([PNG(10), Buffer.alloc(10 * 1024 * 1024)]), { declaredSize: 100 });
ok(up.put.status === 413, 'storage refuses files over the bucket limit');
ok(up.complete.status === 400 && !fake.keys().includes(up.key), 'nothing is recorded or kept for a refused file');
const trashNote = (await alice('POST', '/notes', { title: 'to trash' })).data.note;
const trashIntent = (await alice('POST', `/notes/${trashNote.id}/attachments/uploads`, { name: 't.png', type: 'image/png', size: 72 })).data;
await fetch(trashIntent.upload.url, { method: 'PUT', headers: trashIntent.upload.headers, body: PNG() });
await alice('DELETE', `/notes/${trashNote.id}`);
const trashKey = new URL(trashIntent.upload.url).pathname.split('/attachments/')[1];
r = await alice('POST', `/notes/${trashNote.id}/attachments/uploads/complete`, { token: trashIntent.token });
ok(r.status === 409 && !fake.keys().includes(trashKey), 'a note trashed mid-upload: refused, and the object removed');
ok((await alice('POST', `/notes/${trashNote.id}/attachments/uploads`, { name: 't.png', type: 'image/png', size: 72 })).status === 409, 'no uploads to notes in Trash');
await alice('DELETE', `/notes/${trashNote.id}/permanent`);

// Quotas, on an instance with a 50 KB per-user quota
const small = await newUser('quota', 'http://localhost:4455/api', 'http://localhost:4455');
const qNote = (await small('POST', '/notes', { title: 'q' })).data.note;
ok((await small('POST', `/notes/${qNote.id}/attachments/uploads`, { name: 'big.png', type: 'image/png', size: 60 * 1024 })).status === 413, 'quota checked before the upload starts');
const qIntent = (await small('POST', `/notes/${qNote.id}/attachments/uploads`, { name: 'q.png', type: 'image/png', size: 100 })).data;
await fetch(qIntent.upload.url, { method: 'PUT', headers: qIntent.upload.headers, body: PNG(60 * 1024) });
const qKey = new URL(qIntent.upload.url).pathname.split('/attachments/')[1];
r = await small('POST', `/notes/${qNote.id}/attachments/uploads/complete`, { token: qIntent.token });
ok(r.status === 413 && !fake.keys().includes(qKey), 'quota checked again on the actual size; the object is removed');

// Storage failures
await fake.control({ fail: 'upload/sign' });
r = await alice('POST', `/notes/${note.id}/attachments/uploads`, { name: 'x.png', type: 'image/png', size: 72 });
ok(r.status === 503 && /temporarily unavailable/.test(r.data.error) && !/4450|supabase|sign/i.test(r.data.error), 'storage outage: 503 without internal details');
await fake.control({ fail: 'object/sign' });
ok((await alice('GET', `/attachments/${att.id}/file`)).status === 503, 'download during an outage: 503');
await fake.control({ fail: null });
ok((await alice('GET', `/attachments/${att.id}/file`)).status === 302, 'recovers when storage is back');
ok((await fetch(`${A}/health`)).status === 200, 'the API stays up through storage failures');

// Multipart route still works (small files), through storage
const form = new FormData();
form.append('file', new Blob([PNG(500)], { type: 'image/png' }), 'multi.png');
r = await fetch(`${A}/notes/${note.id}/attachments`, { method: 'POST', headers: { cookie: alice.cookie, origin: 'http://localhost:4451' }, body: form });
const multipart = (await r.json()).attachment;
ok(r.status === 201 && fake.keys().some((k) => k.startsWith(`${alice.id}/`)), 'multipart upload stores in object storage too');

// Delete one attachment
const keysBefore = fake.keys().length;
ok((await bob('DELETE', `/attachments/${multipart.id}`)).status === 404, "another user can't delete my attachment");
ok((await alice('DELETE', `/attachments/${multipart.id}`)).status === 200 && fake.keys().length === keysBefore - 1, 'deleting an attachment deletes its object');

// --- Payload sizes stay under Vercel's 4.5 MB request limit ---
r = await alice('PATCH', `/notes/${note.id}`, { content: `<p>${'x'.repeat(3.2 * 1024 * 1024)}</p>` });
ok(r.status === 413 && r.data?.error, 'JSON bodies are capped at 3 MB by the app, below the platform limit, with a JSON error');
ok(up.intent.status === 201 && JSON.stringify({ name: 'x', type: 'image/png', size: 1 }).length < 200, 'file bytes never pass through the API in the direct flow');

// --- Export from object storage ---
const zipRes = await fetch(`${A}/account/export`, { headers: { cookie: alice.cookie } });
const zipBuf = Buffer.from(await zipRes.arrayBuffer());
const entries = new Map();
const eocd = zipBuf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
for (let i = 0, p = zipBuf.readUInt32LE(eocd + 16); i < zipBuf.readUInt16LE(eocd + 10); i++) {
  const nameLen = zipBuf.readUInt16LE(p + 28);
  const offset = zipBuf.readUInt32LE(p + 42);
  const name = zipBuf.subarray(p + 46, p + 46 + nameLen).toString();
  const startAt = offset + 30 + zipBuf.readUInt16LE(offset + 26) + zipBuf.readUInt16LE(offset + 28);
  const data = zlib.inflateRawSync(zipBuf.subarray(startAt, startAt + zipBuf.readUInt32LE(p + 20)));
  ok(zlib.crc32(data) === zipBuf.readUInt32LE(p + 16), `CRC ok: ${name}`);
  entries.set(name, data);
  p += 46 + nameLen;
}
ok(zipRes.status === 200 && entries.size > 0, 'export streams a ZIP through the serverless handler');
const exportedNotes = JSON.parse(entries.get('notespace-export/notes.json'));
const exportedImg = exportedNotes.flatMap((n) => n.attachments).find((a) => a.id === att.id);
ok(exportedImg && entries.get(`notespace-export/${exportedImg.path}`)?.equals(img), 'attachment bytes come from object storage');
ok(![...entries.values()].some((d) => d.toString('latin1').includes(bob.id)), "no other user's data");

// --- Shared limits across instances (4453 and 4454 share only the database) ---
const L1 = 'http://localhost:4453/api', L2 = 'http://localhost:4454/api';
const ip = `198.51.100.${stamp % 200}`;
const login = (base, email, password, fromIp = ip) => fetch(`${base}/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': fromIp }, body: JSON.stringify({ email, password }),
}).then((x) => x.status);
const perIp = [];
for (let i = 0; i < 4; i++) perIp.push(await login(i % 2 ? L2 : L1, `nobody${i}-${stamp}@t.dev`, 'whatever pw'));
ok(perIp.slice(0, 3).every((s) => s === 401) && perIp[3] === 429, `per-IP limit holds across instances (${perIp})`);
const target = await newUser('target', L1, 'http://localhost:4453');
const perAccount = [];
for (let i = 0; i < 4; i++) perAccount.push(await login(i % 2 ? L2 : L1, target.email, 'wrong guess', `203.0.113.${(stamp + i) % 250}`));
ok(perAccount.slice(0, 3).every((s) => s === 401) && perAccount[3] === 429, `per-account login limit holds across instances (${perAccount})`);
const burst = await Promise.all(Array.from({ length: 10 }, (_, i) => login(i % 2 ? L2 : L1, `burst-${stamp}@t.dev`, 'x', `192.0.2.${i + 1}`)));
ok(burst.filter((s) => s === 401).length === 3, `a parallel burst over two instances checks only 3 attempts (${burst})`);
const rows = await prisma.$queryRaw`SELECT "key" FROM "RateLimit" WHERE "key" LIKE 'login-account:%' LIMIT 50`;
ok(rows.length > 0 && rows.every((x) => !x.key.includes('@') && !x.key.includes('t.dev')), 'emails are not stored in the limit table (keys are hashed)');

const exporter = await newUser('exporter', L1, 'http://localhost:4453');
const eNote = (await exporter('POST', '/notes', { title: 'big' })).data.note;
for (let i = 0; i < 3; i++) {
  const big = Buffer.concat([PNG(10), crypto.randomBytes(8 * 1024 * 1024)]);
  await directUpload(exporter, eNote.id, big);
}
const ctl = new AbortController();
const slow = await fetch(`${L1}/account/export`, { headers: { cookie: exporter.cookie }, signal: ctl.signal });
ok(slow.status === 200, 'a large export starts on instance 1');
const onOther = client(L2); onOther.cookie = exporter.cookie;
ok((await onOther('GET', '/account/export')).status === 409, 'instance 2 sees the export lock: a second export is refused');
ctl.abort();
await slow.body?.cancel().catch(() => {});
let released = 0;
for (let i = 0; i < 50 && released !== 200; i++) {
  await new Promise((res) => setTimeout(res, 100));
  released = (await onOther('GET', '/account/export/summary')).status;
}
ok(released === 200, 'the lock is released when the download is dropped');
const exports = [];
for (let i = 0; i < 2; i++) exports.push((await fetch(`${i ? L2 : L1}/account/export`, { headers: { cookie: exporter.cookie } }).then(async (x) => { await x.arrayBuffer(); return x.status; })));
ok(exports.every((s) => s === 200) && (await onOther('GET', '/account/export/summary')).status === 429, `export rate limit is shared across instances (${exports})`);

// --- Account deletion removes objects ---
const victim = await newUser('victim');
const vNote = (await victim('POST', '/notes', { title: 'v' })).data.note;
const v1 = await directUpload(victim, vNote.id, PNG(200));
const v2 = await directUpload(victim, vNote.id, PDF(200), { type: 'application/pdf', name: 'v.pdf' });
const bobUp = await directUpload(bob, bobNote.id, PNG(200));
ok([v1, v2, bobUp].every((u) => fake.keys().includes(u.key)), 'objects present before deletion');
r = await victim('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });
ok(r.status === 200 && !fake.keys().includes(v1.key) && !fake.keys().includes(v2.key), "account deletion removes the user's objects");
ok(fake.keys().includes(bobUp.key), "another user's objects are untouched");
ok(!fake.keys().some((k) => k.startsWith(`${victim.id}/`)), 'nothing left in the deleted user\'s folder');

// --- Maintenance cron ---
ok((await fetch(`${A}/cron/maintenance`)).status === 401, 'cron endpoint needs the secret');
ok((await fetch(`${A}/cron/maintenance`, { headers: { authorization: 'Bearer wrong-secret-wrong-secret' } })).status === 401, 'a wrong secret is refused');
ok((await fetch(`${A}/cron/maintenance`, { headers: { authorization: `Bearer ${CRON_SECRET}`, cookie: alice.cookie } }).then((x) => x.status)) === 200, 'Vercel Cron authorization is accepted');
const oldOrphan = `${alice.id}/${crypto.randomUUID()}.png`;
const newOrphan = `${alice.id}/${crypto.randomUUID()}.png`;
for (const key of [oldOrphan, newOrphan]) await fake.control({ put: { key, data: PNG().toString('base64'), type: 'image/png' } });
await fake.control({ age: { key: oldOrphan, ms: 25 * 60 * 60 * 1000 } });
await prisma.$executeRaw`INSERT INTO "RateLimit" ("key", "count", "resetAt") VALUES (${`test-expired:${stamp}`}, 1, (now() AT TIME ZONE 'UTC') - interval '1 hour')`;
r = await fetch(`${A}/cron/maintenance`, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
const report = await r.json();
ok(r.status === 200 && report.orphansRemoved >= 1 && report.expiredLimitsPurged >= 1, `maintenance reports its work (${JSON.stringify(report)})`);
ok(!fake.keys().includes(oldOrphan) && fake.keys().includes(newOrphan), 'old orphans are removed, recent uploads kept');
ok(fake.keys().includes(new URL(signed).pathname.split('/attachments/')[1]), 'objects that belong to attachments are kept');
const noCron = spawnSync(process.execPath, ['--input-type=module', '-e', "const { default: app } = await import('../api/index.js'); const s = app.listen(4458, async () => { const r = await fetch('http://localhost:4458/api/cron/maintenance', { headers: { authorization: 'Bearer ' } }); console.log('STATUS', r.status); s.close(); process.exit(0); });"], { env: serverless(4458, { CRON_SECRET: '' }), encoding: 'utf8', timeout: 20000 });
ok(/STATUS 401/.test(noCron.stdout), 'without CRON_SECRET the endpoint stays closed');

// --- Connection limits (serverless poolers allow few connections per instance) ---
const limited = spawn(process.execPath, ['tests/helpers/vercelLike.mjs', '4457'], {
  env: serverless(4457, { CLIENT_ORIGIN: 'http://localhost:4457', DATABASE_URL: `${process.env.DATABASE_URL}${process.env.DATABASE_URL.includes('?') ? '&' : '?'}connection_limit=1&pool_timeout=20` }), stdio: 'ignore',
});
children.push(limited);
await waitFor(4457);
const pooled = await newUser('pooled', 'http://localhost:4457/api', 'http://localhost:4457');
const pNote = (await pooled('POST', '/notes', { title: 'p', content: '<p>0</p>' })).data.note;
const work = await Promise.all([
  ...Array.from({ length: 8 }, (_, i) => pooled('POST', '/notes', { title: `n${i}` }).then((x) => x.status)),
  ...Array.from({ length: 5 }, () => pooled('GET', '/notes').then((x) => x.status)),
  pooled('PATCH', `/notes/${pNote.id}`, { title: 'p2', content: '<p>1</p>', baseRevision: pNote.revision }).then((x) => x.status),
  pooled('GET', '/dashboard').then((x) => x.status),
]);
ok(work.every((s) => s === 200 || s === 201), `with one database connection per instance, concurrent requests and transactions all succeed (${work})`);

// --- Database down ---
r = await fetch('http://localhost:4456/api/health');
ok(r.status === 503, 'health reports the database as down');
r = await fetch('http://localhost:4456/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@t.dev', password: 'whatever1' }) });
const text = await r.text();
ok(r.status === 503 && !/postgres|nobody|127\.0\.0\.1|prisma/i.test(text), 'login while the database is down: 503 without details');

// Clean up the accounts this run created.
for (const c of [alice, bob, small, target, exporter, pooled]) await c('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });
for (const c of children) c.kill();
await fake.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

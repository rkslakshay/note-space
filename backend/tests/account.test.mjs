// Account settings, data export and account deletion. Starts its own servers (ports 4410-4412) with a
// temporary upload folder, so real attachment files are never touched. Uses the database in .env and
// creates @t.dev users; the accounts it deletes through the API are gone afterwards, the rest can be
// removed with the cleanup script.
import 'dotenv/config';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };

const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-account-test-'));
const servers = [];
function start(port, env, args = ['src/index.js']) {
  const child = spawn(process.execPath, args, {
    env: { ...process.env, PORT: String(port), UPLOAD_DIR: uploadDir, SERVE_FRONTEND: 'false', NODE_ENV: 'development', ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.log = '';
  child.stderr.on('data', (d) => { child.log += d; });
  child.port = port;
  servers.push(child);
}
async function waitFor(port) {
  for (let i = 0; i < 100; i++) {
    try { await fetch(`http://localhost:${port}/api/health`); return; } catch { await new Promise((r) => setTimeout(r, 150)); }
  }
  throw new Error(`server on ${port} did not start: ${servers.find((c) => c.port === port)?.log.slice(-600)}`);
}
const BASE = 'http://localhost:4410/api';
const LIMITED = 'http://localhost:4411/api';
const BROKEN = 'http://localhost:4412/api';
const THROTTLED = 'http://localhost:4413/api';
start(4410, { AUTH_RATE_LIMIT: '1000', EXPORT_RATE_LIMIT: '1000' });
start(4411, { AUTH_RATE_LIMIT: '3', EXPORT_RATE_LIMIT: '2' });
// A server whose database is unreachable (index.js would refuse to start, as it should).
start(4412, { DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/none?connect_timeout=1' }, ['-e', "import('./src/app.js').then(({ app }) => app.listen(4412))"]);
start(4413, { AUTH_RATE_LIMIT: '1000', LOGIN_ACCOUNT_LIMIT: '3', TRUST_PROXY: '1' });
await Promise.all([waitFor(4410), waitFor(4411), waitFor(4412), waitFor(4413)]);

function client(base = BASE) {
  const c = async (method, url, body, headers = {}) => {
    const h = { ...headers };
    if (c.cookie) h.cookie = c.cookie;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) c.cookie = set.split(';')[0];
    c.lastSetCookie = set;
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
    return { status: res.status, data, headers: res.headers };
  };
  return c;
}
const stamp = Date.now();
const PASSWORD = 'correct horse battery';
async function newUser(label, base = BASE) {
  const c = client(base);
  const email = `acct-${label}-${stamp}@t.dev`;
  const r = await c('POST', '/auth/register', { name: label, email, password: PASSWORD });
  if (r.status !== 201) throw new Error(`register failed: ${r.status}`);
  c.email = email;
  c.id = r.data.user.id;
  return c;
}
const asClient = (cookie, base = BASE) => { const c = client(base); c.cookie = cookie; return c; };

// Reads an archive independently of the writer: central directory, then every entry with its CRC.
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('no end-of-central-directory record');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory record');
    const compressed = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (buf.readUInt32LE(offset) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
    const start = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const data = zlib.inflateRawSync(buf.subarray(start, start + compressed));
    if (zlib.crc32(data) !== buf.readUInt32LE(p + 16)) throw new Error(`CRC mismatch for ${name}`);
    if (data.length !== buf.readUInt32LE(p + 24)) throw new Error(`size mismatch for ${name}`);
    entries.set(name, data);
    p += 46 + nameLen;
  }
  return entries;
}
async function download(c, headers = {}, base = BASE) {
  const res = await fetch(`${base}/account/export`, { headers: { cookie: c.cookie, ...headers } });
  return { res, buf: Buffer.from(await res.arrayBuffer()) };
}
const jsonEntry = (zip, name) => JSON.parse(zip.get(`notespace-export/${name}`).toString('utf8'));

const PNG = (extra = 16) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(extra)]);
async function upload(c, noteId, name, bytes = PNG(), type = 'image/png') {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type }), name);
  const res = await fetch(`${BASE}/notes/${noteId}/attachments`, { method: 'POST', headers: { cookie: c.cookie }, body: form });
  return { status: res.status, attachment: (await res.json()).attachment };
}
// Stored objects as keys ("<userId>/<uuid>.<ext>"), wherever they sit under the upload folder.
const storedFiles = () => new Set(fs.readdirSync(uploadDir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => path.relative(uploadDir, path.join(e.parentPath, e.name)).split(path.sep).join('/')));

// --- Requires authentication ---
const anon = client();
for (const [m, u] of [['PATCH', '/account/profile'], ['PATCH', '/account/preferences'], ['POST', '/account/password'], ['DELETE', '/account'], ['GET', '/account/export'], ['GET', '/account/export/summary']]) {
  ok((await anon(m, u, m === 'GET' ? undefined : {})).status === 401, `${m} ${u} requires authentication`);
}

// --- Profile ---
const alice = await newUser('alice');
let r = await alice('GET', '/auth/me');
ok(r.status === 200 && r.data.user.name === 'alice' && r.data.user.email === alice.email && !Number.isNaN(Date.parse(r.data.user.createdAt)), 'me returns name, email and creation date');
ok(!JSON.stringify(r.data).match(/passwordHash|tokenVersion/), 'me exposes no hash or token version');
r = await alice('PATCH', '/account/profile', { name: '  Alice Liddell  ' });
ok(r.status === 200 && r.data.user.name === 'Alice Liddell', 'display name is updated and trimmed');
ok((await alice('GET', '/auth/me')).data.user.name === 'Alice Liddell', 'display name persists');
r = await alice('PATCH', '/account/profile', { name: 'Evil', email: 'evil@t.dev', passwordHash: 'x', tokenVersion: 99 });
const row = await prisma.user.findUnique({ where: { id: alice.id } });
ok(r.status === 200 && row.email === alice.email && row.tokenVersion === 0 && row.passwordHash !== 'x', 'email, hash and token version cannot be set through the profile');
await alice('PATCH', '/account/profile', { name: 'Alice Liddell' });
for (const [name, why] of [['', 'empty'], ['   ', 'blank'], ['x'.repeat(81), 'too long'], [123, 'not a string'], ['bad\u0007name', 'control character']]) {
  ok((await alice('PATCH', '/account/profile', { name })).status === 400, `name rejected: ${why}`);
}
r = await alice('PATCH', '/account/profile', { name: '<script>alert(1)</script>' });
ok(r.status === 200 && r.data.user.name === '<script>alert(1)</script>', 'markup in a name is stored as plain text (React escapes it)');
await alice('PATCH', '/account/profile', { name: 'Alice Liddell' });
const malformed = await fetch(`${BASE}/account/profile`, { method: 'PATCH', headers: { cookie: alice.cookie, 'content-type': 'application/json' }, body: '{oops' });
ok(malformed.status === 400, 'malformed JSON is a 400');

// --- Preferences ---
r = await alice('GET', '/auth/me');
ok(r.data.user.preferences.theme === null && r.data.user.preferences.notesView === null, 'preferences start unset');
r = await alice('PATCH', '/account/preferences', { theme: 'dark' });
ok(r.status === 200 && r.data.user.preferences.theme === 'dark' && r.data.user.preferences.notesView === null, 'theme saved, other preference untouched');
r = await alice('PATCH', '/account/preferences', { notesView: 'list' });
ok(r.data.user.preferences.theme === 'dark' && r.data.user.preferences.notesView === 'list', 'view saved, theme kept');
const aliceDevice2 = client();
r = await aliceDevice2('POST', '/auth/login', { email: alice.email, password: PASSWORD });
ok(r.status === 200 && r.data.user.preferences.theme === 'dark' && r.data.user.preferences.notesView === 'list', 'preferences come back on a new login');
for (const body of [{ theme: 'neon' }, { notesView: 'cards' }, { theme: 1 }, {}, { unknown: 'x' }]) {
  ok((await alice('PATCH', '/account/preferences', body)).status === 400, `invalid preferences rejected: ${JSON.stringify(body)}`);
}

// --- Password change ---
const bystander = await newUser('bystander');
const oldCookie = alice.cookie;
const device2Cookie = aliceDevice2.cookie;
const hashBefore = (await prisma.user.findUnique({ where: { id: alice.id } })).passwordHash;
r = await alice('POST', '/account/password', { currentPassword: 'wrong password', newPassword: 'a brand new password' });
ok(r.status === 400 && r.data.details?.[0]?.field === 'currentPassword', 'wrong current password rejected, naming the field');
ok((await prisma.user.findUnique({ where: { id: alice.id } })).passwordHash === hashBefore, 'wrong current password changes nothing');
ok((await asClient(device2Cookie)('GET', '/auth/me')).status === 200, 'wrong current password signs nobody out');
for (const [body, why] of [
  [{ currentPassword: PASSWORD, newPassword: 'short' }, 'too short'],
  [{ currentPassword: PASSWORD, newPassword: 'x'.repeat(73) }, 'over 72 bytes'],
  [{ currentPassword: PASSWORD, newPassword: 'é'.repeat(37) }, 'over 72 bytes in UTF-8'],
  [{ currentPassword: PASSWORD, newPassword: PASSWORD }, 'same as current'],
  [{ currentPassword: PASSWORD }, 'missing new password'],
  [{ newPassword: 'a brand new password' }, 'missing current password'],
]) {
  ok((await alice('POST', '/account/password', body)).status === 400, `password change rejected: ${why}`);
}
r = await alice('POST', '/account/password', { currentPassword: PASSWORD, newPassword: 'a brand new password' });
ok(r.status === 200 && JSON.stringify(r.data) === '{"ok":true}', 'password changed; response holds no secrets');
ok(/HttpOnly/i.test(alice.lastSetCookie) && /SameSite=Lax/i.test(alice.lastSetCookie), 'fresh session cookie is HttpOnly and SameSite=Lax');
const after = await prisma.user.findUnique({ where: { id: alice.id } });
ok(after.passwordHash !== hashBefore && after.passwordHash.startsWith('$2') && !after.passwordHash.includes('brand new'), 'new password is stored as a bcrypt hash');
ok((await asClient(oldCookie)('GET', '/auth/me')).status === 401, 'the old token on this device stops working');
ok((await asClient(device2Cookie)('GET', '/notes')).status === 401, 'sessions on other devices stop working');
ok((await alice('GET', '/auth/me')).status === 200, 'this device stays signed in with its new token');
ok((await client()('POST', '/auth/login', { email: alice.email, password: PASSWORD })).status === 401, 'old password no longer logs in');
ok((await client()('POST', '/auth/login', { email: alice.email, password: 'a brand new password' })).status === 200, 'new password logs in');
ok((await bystander('GET', '/auth/me')).status === 200, "another user's session is unaffected");

// Tokens issued before tokenVersion existed have no `ver` claim: valid until the first password change.
const legacyUser = await newUser('legacy');
const legacy = asClient(`ns_token=${jwt.sign({ sub: legacyUser.id }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h', jwtid: crypto.randomUUID() })}`);
ok((await legacy('GET', '/auth/me')).status === 200, 'existing sessions keep working after the upgrade');
await legacyUser('POST', '/account/password', { currentPassword: PASSWORD, newPassword: 'another new password' });
ok((await legacy('GET', '/auth/me')).status === 401, 'a pre-upgrade token also dies on password change');
const forged = asClient(`ns_token=${jwt.sign({ sub: legacyUser.id, ver: 999 }, 'not-the-real-secret-not-the-real-secret', { algorithm: 'HS256', expiresIn: '1h', jwtid: crypto.randomUUID() })}`);
ok((await forged('GET', '/auth/me')).status === 401, 'forged token rejected');

// Two simultaneous changes: only one may win, and whoever wins keeps a working session.
const racer = await newUser('racer');
const results = await Promise.all(['racing password one', 'racing password two'].map(async (newPassword) => {
  const res = await fetch(`${BASE}/account/password`, { method: 'POST', headers: { cookie: racer.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: PASSWORD, newPassword }) });
  return { status: res.status, newPassword };
}));
const wins = results.filter((x) => x.status === 200);
ok(wins.length === 1 && results.some((x) => x.status === 409 || x.status === 401), `simultaneous password changes: one wins (${results.map((x) => x.status)})`);
ok(wins.length === 1 && (await client()('POST', '/auth/login', { email: racer.email, password: wins[0].newPassword })).status === 200, "the winner's password is the one in effect");

// --- List performance fix: excerpts are cut in the database, and stay correct ---
const lister = await newUser('lister');
const longText = 'héllo wörld '.repeat(50000);
const longNote = (await lister('POST', '/notes', { title: 'Long', content: `<p>${longText}</p>` })).data.note;
const emptyNote = (await lister('POST', '/notes', { title: 'Empty' })).data.note;
r = await lister('GET', '/notes');
ok(r.status === 200 && r.data.notes.length === 2, 'notes list works');
const longItem = r.data.notes.find((n) => n.id === longNote.id);
ok(longItem.excerpt === longText.trim().slice(0, 240), 'list excerpt is the first 240 characters, including non-ASCII');
ok(r.data.notes.find((n) => n.id === emptyNote.id).excerpt === '', 'an empty note has an empty excerpt');
ok(!('plainText' in longItem) && !('content' in longItem), 'lists carry no full note text');
r = await lister('GET', '/dashboard');
ok(r.status === 200 && r.data.recent.find((n) => n.id === longNote.id).excerpt.length === 240, 'dashboard gets excerpts too');
await lister('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });

// --- CSRF / origin ---
const evil = { origin: 'https://evil.example' };
for (const [m, u, body] of [['PATCH', '/account/profile', { name: 'x' }], ['PATCH', '/account/preferences', { theme: 'dark' }], ['POST', '/account/password', { currentPassword: 'a brand new password', newPassword: 'hacked password' }], ['DELETE', '/account', { password: 'a brand new password', confirmation: 'DELETE' }]]) {
  ok((await alice(m, u, body, evil)).status === 403, `${m} ${u} rejects a foreign Origin`);
}
ok((await alice('POST', '/auth/logout', undefined, evil)).status === 403 && (await alice('GET', '/auth/me')).status === 200, 'still signed in after the blocked requests');

// --- Rate limits (per account, on an instance with tiny limits) ---
const limited = await newUser('limited', LIMITED);
const attempts = [];
for (let i = 0; i < 4; i++) attempts.push((await limited('POST', '/account/password', { currentPassword: 'guess', newPassword: 'whatever password' })).status);
ok(attempts.slice(0, 3).every((s) => s === 400) && attempts[3] === 429, `password guesses are rate limited (${attempts})`);
ok((await limited('DELETE', '/account', { password: 'guess', confirmation: 'DELETE' })).status === 429, 'deletion shares the password-guess limit');

// --- Per-account login throttling (limit of 3, each attempt from a different IP) ---
let ipCounter = 10;
const tryLogin = async (email, password) => {
  const res = await fetch(`${THROTTLED}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${ipCounter++}` },
    body: JSON.stringify({ email, password }),
  });
  return { status: res.status, retryAfter: res.headers.get('retry-after'), text: await res.text(), cookie: res.headers.get('set-cookie') };
};
const target = await newUser('throttled', THROTTLED);
const bystanderT = await newUser('notthrottled', THROTTLED);
const tries = [];
for (let i = 0; i < 3; i++) tries.push((await tryLogin(target.email, 'wrong guess')).status);
ok(tries.every((s) => s === 401), `first attempts are ordinary failures (${tries})`);
let blocked = await tryLogin(target.email, 'another guess');
ok(blocked.status === 429 && Number(blocked.retryAfter) > 0, 'further guesses from a new IP are refused, with Retry-After');
blocked = await tryLogin(target.email, PASSWORD);
ok(blocked.status === 429 && !blocked.cookie, 'even the correct password gets no session while throttled');
blocked = await tryLogin(target.email.toUpperCase(), 'guess');
ok(blocked.status === 429, 'changing the case of the email does not get around it');
ok((await tryLogin(bystanderT.email, PASSWORD)).status === 200, 'other accounts can still log in');
ok((await target('GET', '/auth/me')).status === 200, "the account's existing sessions keep working");
const unknown = `nobody-${stamp}@t.dev`;
const unknownTries = [];
for (let i = 0; i < 4; i++) unknownTries.push((await tryLogin(unknown, 'wrong guess')).status);
ok(unknownTries.join() === '401,401,401,429', `an unknown email behaves the same, so existence isn't revealed (${unknownTries})`);
ok(blocked.text.includes('Too many login attempts') && !/passwordHash|prisma/i.test(blocked.text), 'the refusal gives nothing away');
const parallel = await Promise.all(Array.from({ length: 8 }, () => tryLogin(`burst-${stamp}@t.dev`, 'wrong guess')));
ok(parallel.filter((x) => x.status === 401).length === 3 && parallel.filter((x) => x.status === 429).length === 5, 'a parallel burst gets only the allowed attempts checked');
await tryLogin(bystanderT.email, 'typo');
await tryLogin(bystanderT.email, 'typo');
ok((await tryLogin(bystanderT.email, PASSWORD)).status === 200, 'a correct login within the limit succeeds');
const afterReset = [];
for (let i = 0; i < 2; i++) afterReset.push((await tryLogin(bystanderT.email, 'typo')).status);
ok(afterReset.every((s) => s === 401) && (await tryLogin(bystanderT.email, PASSWORD)).status === 200, 'a successful login resets the count');
await bystanderT('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });
await target('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });

// --- Export ---
const exporter = await newUser('exporter');
const other = await newUser('other');
const f1 = (await exporter('POST', '/folders', { name: 'Work', color: 'teal' })).data.folder;
const t1 = (await exporter('POST', '/tags', { name: 'urgent' })).data.tag;
const t2 = (await exporter('POST', '/tags', { name: 'later' })).data.tag;
const activeHtml = '<h1>Active</h1><p>Unicode: héllo 日本語 “quotes” \\ back</p>';
const active = (await exporter('POST', '/notes', { title: 'Active note', content: activeHtml, folderId: f1.id, tagIds: [t1.id, t2.id] })).data.note;
const archived = (await exporter('POST', '/notes', { title: 'Archived note', content: '<p>archived body</p>' })).data.note;
await exporter('PATCH', `/notes/${archived.id}`, { isArchived: true, isPinned: true });
const trashed = (await exporter('POST', '/notes', { title: 'Trashed note', content: '<p>trashed body</p>' })).data.note;
await exporter('DELETE', `/notes/${trashed.id}`);
// One note with a version: use the interval rule (first change of a note with no versions snapshots).
const versioned = (await exporter('POST', '/notes', { title: 'V1 title', content: '<p>first text</p>' })).data.note;
await exporter('PATCH', `/notes/${versioned.id}`, { title: 'V2 title', content: '<p>second text</p>', baseRevision: versioned.revision });

const imgBytes = PNG(2000);
const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(500)]);
const img = await upload(exporter, active.id, 'photo.png', imgBytes);
const pdf = await upload(exporter, active.id, 'report.pdf', pdfBytes, 'application/pdf');
const nasty = [];
for (const name of ['..\\..\\evil.png', 'CON.png', 'a:b*c?.png', 'name\u202egnp.png', `${'long'.repeat(100)}.png`, '.hidden.png', '日本語.png']) {
  nasty.push(await upload(exporter, versioned.id, name));
}
ok(img.status === 201 && pdf.status === 201 && nasty.every((x) => x.status === 201), 'test attachments uploaded');

// Data that must not leak in.
const otherNote = (await other('POST', '/notes', { title: 'OTHER-SECRET-TITLE', content: '<p>OTHER-SECRET-BODY</p>' })).data.note;
await other('POST', '/folders', { name: 'OTHER-SECRET-FOLDER' });
await other('POST', '/tags', { name: 'OTHER-SECRET-TAG' });
const otherFile = await upload(other, otherNote.id, 'OTHER-SECRET-FILE.png');

r = await exporter('GET', '/account/export/summary');
ok(r.status === 200 && r.data.summary.notes === 4 && r.data.summary.attachments === 9 && r.data.summary.folders === 1 && r.data.summary.tags === 2 && r.data.summary.versions === 1, 'summary counts match');
ok(r.data.summary.estimatedBytes > 0, 'summary gives a size estimate');

const { res: zipRes, buf: zipBuf } = await download(exporter);
ok(zipRes.status === 200 && zipRes.headers.get('content-type') === 'application/zip', 'export is a ZIP');
ok(/^attachment; filename="notespace-export-\d{4}-\d\d-\d\d\.zip"$/.test(zipRes.headers.get('content-disposition')), 'export downloads with a safe file name');
ok(zipRes.headers.get('cache-control') === 'no-store', 'export is not cached');
let zip;
try { zip = readZip(zipBuf); } catch (err) { ok(false, `archive is valid: ${err.message}`); process.exit(1); }
ok(true, 'archive parses and every entry passes its CRC check');
for (const n of ['manifest', 'notes', 'folders', 'tags', 'versions']) ok(zip.has(`notespace-export/${n}.json`), `${n}.json present`);
ok([...zip.keys()].every((n) => n.startsWith('notespace-export/')), 'everything sits under notespace-export/');

const manifest = jsonEntry(zip, 'manifest.json');
const notes = jsonEntry(zip, 'notes.json');
const folders = jsonEntry(zip, 'folders.json');
const tags = jsonEntry(zip, 'tags.json');
const versions = jsonEntry(zip, 'versions.json');
ok(manifest.format === 'notespace-export' && manifest.formatVersion === 1 && !Number.isNaN(Date.parse(manifest.exportedAt)), 'manifest identifies the format');
ok(manifest.account.id === exporter.id && manifest.account.email === exporter.email, 'manifest identifies the account');
ok(manifest.counts.notes === 4 && manifest.counts.versions === 1 && manifest.counts.folders === 1 && manifest.counts.tags === 2 && manifest.counts.attachments === 9, 'manifest counts match the contents');
ok(manifest.missingAttachments.length === 0, 'no attachments missing');
ok(notes.length === 4, 'all notes exported');
const byTitle = Object.fromEntries(notes.map((n) => [n.title, n]));
const a1 = byTitle['Active note'];
ok(a1.content === activeHtml, 'rich-text HTML preserved exactly, including Unicode and escapes');
ok(a1.folderId === f1.id && folders[0].id === f1.id && folders[0].name === 'Work' && folders[0].color === 'teal', 'folder relationship preserved');
ok(a1.tagIds.length === 2 && a1.tagIds.every((id) => tags.some((t) => t.id === id)), 'tag relationships preserved');
ok(!Number.isNaN(Date.parse(a1.createdAt)) && !Number.isNaN(Date.parse(a1.updatedAt)), 'timestamps included');
ok(byTitle['Archived note'].isArchived === true && byTitle['Archived note'].isPinned === true, 'archived and pinned state exported');
ok(byTitle['Trashed note'].deletedAt !== null, 'notes in Trash exported with deletedAt');
ok(versions.length === 1 && versions[0].noteId === versioned.id && versions[0].title === 'V1 title' && versions[0].content === '<p>first text</p>', 'version history exported, linked to its note');

const meta = a1.attachments.find((a) => a.originalName === 'photo.png');
ok(meta?.id === img.attachment.id && meta.mimeType === 'image/png' && meta.size === imgBytes.length, 'attachment metadata exported');
ok(zip.get(`notespace-export/${meta.path}`)?.equals(imgBytes), 'image bytes identical');
const pdfMeta = a1.attachments.find((a) => a.originalName === 'report.pdf');
ok(zip.get(`notespace-export/${pdfMeta.path}`)?.equals(pdfBytes), 'PDF bytes identical');

const attachmentPaths = [...zip.keys()].filter((n) => n.includes('/attachments/'));
ok(attachmentPaths.length === 9, 'one file per attachment');
ok(attachmentPaths.every((p) => {
  const parts = p.split('/');
  return parts.length === 3 && !/[<>:"\\|?*\u0000-\u001f\u202a-\u202e]/.test(p) && !parts.includes('..') && !parts[2].startsWith('.') && parts[2].length < 170;
}), 'attachment paths are safe to extract on any OS');
ok(attachmentPaths.some((p) => p.endsWith('日本語.png')), 'non-ASCII file names kept');
ok(byTitle['V2 title'].attachments.every((a) => a.path && zip.has(`notespace-export/${a.path}`)), 'every path in notes.json exists in the archive');

const everything = Buffer.concat([...zip.values()]).toString('latin1');
const exporterRow = await prisma.user.findUnique({ where: { id: exporter.id } });
ok(!everything.includes(exporterRow.passwordHash), 'password hash not in the export');
ok(!/passwordHash|tokenVersion|storedName|JWT_SECRET/.test(everything), 'no secret or internal field names in the export');
ok(!everything.includes(process.env.JWT_SECRET), 'JWT secret not in the export');
ok(!everything.includes(exporter.cookie.split('=')[1]), 'session token not in the export');
ok(!everything.includes(other.id) && !/OTHER-SECRET/.test(everything), "another user's data is not in the export");
const otherZip = readZip((await download(other)).buf);
const otherAll = Buffer.concat([...otherZip.values()]).toString('latin1');
ok(jsonEntry(otherZip, 'notes.json').length === 1 && !otherAll.includes(exporter.id) && !otherAll.includes('Active note'), "each user's export holds only their own data");
ok(otherZip.has(`notespace-export/attachments/${otherFile.attachment.id}-OTHER-SECRET-FILE.png`), 'the other user gets their own file');

// A file missing on disk is reported, not silently dropped, and doesn't break the rest.
const missingRow = await prisma.attachment.findUnique({ where: { id: nasty[0].attachment.id } });
const parked = path.join(os.tmpdir(), `ns-parked-${stamp}`);
fs.renameSync(path.join(uploadDir, missingRow.storedName), parked);
const zipMissing = readZip((await download(exporter)).buf);
const missingManifest = jsonEntry(zipMissing, 'manifest.json');
ok(missingManifest.missingAttachments.length === 1 && missingManifest.missingAttachments[0].id === missingRow.id && missingManifest.counts.attachments === 8, 'missing file listed in the manifest');
ok(jsonEntry(zipMissing, 'notes.json').flatMap((n) => n.attachments).find((a) => a.id === missingRow.id).path === null, 'missing file has a null path in notes.json');
fs.renameSync(parked, path.join(uploadDir, missingRow.storedName));

// Empty account, and an external tool's opinion of the archive.
const empty = await newUser('empty');
const emptyZip = readZip((await download(empty)).buf);
ok(jsonEntry(emptyZip, 'notes.json').length === 0 && jsonEntry(emptyZip, 'versions.json').length === 0, 'an empty account exports valid empty arrays');
const zipPath = path.join(uploadDir, '..', `ns-test-${stamp}.zip`);
fs.writeFileSync(zipPath, zipBuf);
const py = spawnSync('python', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip() or "OK", len(z.namelist()))', zipPath], { encoding: 'utf8' });
if (py.status === 0) ok(py.stdout.trim() === 'OK 14', `python zipfile accepts the archive (${py.stdout.trim()})`);
else console.log('note: python not available, external ZIP check skipped');
fs.rmSync(zipPath, { force: true });

// Cross-site navigation, concurrency, and a client that disappears.
ok((await download(exporter, { 'sec-fetch-site': 'cross-site' })).res.status === 403, 'export refuses cross-site navigation');
ok((await download(exporter, { 'sec-fetch-site': 'same-origin' })).res.status === 200, 'export allows the app itself');

const big = (await exporter('POST', '/notes', { title: 'Big attachments', content: '' })).data.note;
for (let i = 0; i < 3; i++) await upload(exporter, big.id, `big${i}.png`, PNG(8 * 1024 * 1024));
const controller = new AbortController();
const slow = await fetch(`${BASE}/account/export`, { headers: { cookie: exporter.cookie }, signal: controller.signal });
ok(slow.status === 200, 'large export starts');
r = await exporter('GET', '/account/export');
ok(r.status === 409, 'a second export while one is running is refused');
ok((await exporter('GET', '/account/export/summary')).status === 409, 'summary reports the running export');
ok((await other('GET', '/account/export/summary')).status === 200, "another user isn't blocked by it");
controller.abort();
await slow.body?.cancel().catch(() => {});
let retried = 0;
for (let i = 0; i < 40 && retried !== 200; i++) {
  await new Promise((res) => setTimeout(res, 100));
  retried = (await exporter('GET', '/account/export/summary')).status;
}
ok(retried === 200, 'a dropped download releases the export lock');
ok((await fetch(`${BASE}/health`)).status === 200, 'server survives a dropped download');
const bigZip = readZip((await download(exporter)).buf);
ok(jsonEntry(bigZip, 'manifest.json').counts.attachments === 12, 'large export completes and verifies');

const limitedExporter = await newUser('limitedexport', LIMITED);
const statuses = [];
for (let i = 0; i < 3; i++) statuses.push((await download(limitedExporter, {}, LIMITED)).res.status);
ok(statuses[0] === 200 && statuses[1] === 200 && statuses[2] === 429, `exports are rate limited per user (${statuses})`);
ok((await limitedExporter('GET', '/account/export/summary')).status === 429, 'summary warns before a refused download');

// --- Account deletion ---
const victim = await newUser('victim');
const victimDevice2 = client();
await victimDevice2('POST', '/auth/login', { email: victim.email, password: PASSWORD });
const vFolder = (await victim('POST', '/folders', { name: 'F' })).data.folder;
const vTag = (await victim('POST', '/tags', { name: 'T' })).data.tag;
const vNote = (await victim('POST', '/notes', { title: 'one', content: '<p>one</p>', folderId: vFolder.id, tagIds: [vTag.id] })).data.note;
await victim('PATCH', `/notes/${vNote.id}`, { title: 'two', content: '<p>two</p>', baseRevision: vNote.revision });
const vFile = (await upload(victim, vNote.id, 'victim.png')).attachment;
const vFileRow = await prisma.attachment.findUnique({ where: { id: vFile.id } });
const survivor = await newUser('survivor');
const sNote = (await survivor('POST', '/notes', { title: 'keep me', content: '<p>keep</p>' })).data.note;
await survivor('PATCH', `/notes/${sNote.id}`, { title: 'keep me 2', content: '<p>keep 2</p>', baseRevision: sNote.revision });
const sFile = (await upload(survivor, sNote.id, 'survivor.png')).attachment;
const sFileRow = await prisma.attachment.findUnique({ where: { id: sFile.id } });
const counts = (userId) => Promise.all([
  prisma.note.count({ where: { userId } }), prisma.folder.count({ where: { userId } }), prisma.tag.count({ where: { userId } }),
  prisma.noteVersion.count({ where: { userId } }), prisma.attachment.count({ where: { userId } }),
]);
ok((await counts(victim.id)).every((n) => n === 1), 'victim has one of everything before deletion');

for (const [body, why] of [
  [{ password: 'wrong', confirmation: 'DELETE' }, 'wrong password'],
  [{ password: PASSWORD, confirmation: 'delete' }, 'wrong confirmation word'],
  [{ password: PASSWORD }, 'no confirmation'],
  [{ confirmation: 'DELETE' }, 'no password'],
  [{}, 'empty body'],
]) {
  ok((await victim('DELETE', '/account', body)).status === 400, `deletion refused: ${why}`);
}
ok((await counts(victim.id)).every((n) => n === 1) && storedFiles().has(vFileRow.storedName), 'refused deletions change nothing');
ok((await prisma.user.count({ where: { id: victim.id } })) === 1, 'account still exists after refusals');

const victimCookie = victim.cookie;
r = await victim('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });
ok(r.status === 200 && /ns_token=;/.test(victim.lastSetCookie), 'deletion succeeds and clears the cookie');
ok((await prisma.user.count({ where: { id: victim.id } })) === 0, 'user row gone');
ok((await counts(victim.id)).every((n) => n === 0), 'notes, folders, tags, versions and attachment records gone');
ok((await prisma.noteTag.count({ where: { noteId: vNote.id } })) === 0, 'note-tag links gone');
ok(!storedFiles().has(vFileRow.storedName), 'attachment file removed from disk');
ok((await asClient(victimCookie)('GET', '/notes')).status === 401, 'the token used for deletion is dead');
ok((await victimDevice2('GET', '/notes')).status === 401, 'tokens on other devices are dead');
ok((await victimDevice2('POST', '/notes', { title: 'ghost' })).status === 401, 'a dead token cannot write');
ok((await client()('POST', '/auth/login', { email: victim.email, password: PASSWORD })).status === 401, 'the deleted account cannot log in');
ok((await counts(survivor.id)).every((n, i) => n === [1, 0, 0, 1, 1][i]) && storedFiles().has(sFileRow.storedName), "another user's data and files are untouched");
ok((await survivor('GET', `/notes/${sNote.id}`)).data.note.title === 'keep me 2', "another user's note is intact");
const reborn = client();
r = await reborn('POST', '/auth/register', { name: 'New', email: victim.email, password: PASSWORD });
ok(r.status === 201 && r.data.user.id !== victim.id, 'the email can be registered again, as a new account');
ok((await reborn('GET', '/notes')).data.notes.length === 0, 'the new account inherits nothing');
ok((await asClient(victimCookie)('GET', '/notes')).status === 401, "the old account's token doesn't work for the new one");
await reborn('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });

// A concurrent upload during deletion must not leave a file or a row behind.
const racerDel = await newUser('racerdel');
const raceNote = (await racerDel('POST', '/notes', { title: 'race' })).data.note;
const before = storedFiles().size;
const uploads = Array.from({ length: 6 }, (_, i) => upload(racerDel, raceNote.id, `r${i}.png`).catch(() => ({ status: 0 })));
const del = racerDel('DELETE', '/account', { password: PASSWORD, confirmation: 'DELETE' });
await Promise.all(uploads);
ok((await del).status === 200, 'deletion wins against simultaneous uploads');
await new Promise((res) => setTimeout(res, 300));
ok((await prisma.attachment.count({ where: { userId: racerDel.id } })) === 0, 'no attachment rows survive the race');
ok(storedFiles().size === before, `no files survive the race (${before} -> ${storedFiles().size})`);

// --- Orphan cleanup script ---
const orphan = `${crypto.randomUUID()}.png`;
const youngOrphan = `${crypto.randomUUID()}.png`;
const foreign = 'not-ours.txt';
for (const n of [orphan, youngOrphan, foreign]) fs.writeFileSync(path.join(uploadDir, n), 'x');
const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
fs.utimesSync(path.join(uploadDir, orphan), old, old);
fs.utimesSync(path.join(uploadDir, foreign), old, old);
const script = (...args) => spawnSync(process.execPath, ['scripts/cleanup-orphan-files.mjs', ...args], { env: { ...process.env, UPLOAD_DIR: uploadDir }, encoding: 'utf8' });
let out = script();
ok(/1 orphaned/.test(out.stdout) && /Dry run/.test(out.stdout) && fs.existsSync(path.join(uploadDir, orphan)), 'orphan script defaults to a dry run');
out = spawnSync(process.execPath, ['scripts/cleanup-orphan-files.mjs', '--confirm'], { env: { ...process.env, UPLOAD_DIR: uploadDir, NODE_ENV: 'production' }, encoding: 'utf8' });
ok(out.status === 1 && fs.existsSync(path.join(uploadDir, orphan)), 'orphan script refuses to delete in production');
out = script('--confirm');
ok(!fs.existsSync(path.join(uploadDir, orphan)), 'orphan script removes an old orphan');
ok(fs.existsSync(path.join(uploadDir, youngOrphan)), 'orphan script keeps recent files (possible upload in progress)');
ok(fs.existsSync(path.join(uploadDir, foreign)), "orphan script ignores files that aren't NoteSpace's");
ok(storedFiles().has(sFileRow.storedName), 'orphan script keeps files that have a row');

// --- Database failure ---
r = await fetch(`${BROKEN}/health`);
ok(r.status === 503 && (await r.json()).ok === false, 'health reports the database as down');
r = await fetch(`${BROKEN}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@t.dev', password: 'whatever1' }) });
let text = await r.text();
ok(r.status === 503, `login returns 503 when the database is down (${r.status})`);
ok(!/postgres|nobody|127\.0\.0\.1|prisma|P10\d\d/i.test(text), 'the error reveals no connection details');
const brokenCookie = alice.cookie;
for (const [m, u] of [['GET', '/notes'], ['PATCH', '/account/profile'], ['GET', '/account/export']]) {
  r = await fetch(BROKEN + u, { method: m, headers: { cookie: brokenCookie, 'content-type': 'application/json' }, body: m === 'GET' ? undefined : '{"name":"x"}' });
  text = await r.text();
  ok(r.status === 503 && !/postgres|nobody|prisma/i.test(text), `${m} ${u} returns 503 without details (${r.status})`);
}

// Clean up what this run created; accounts deleted above are already gone.
for (const c of [alice, bystander, exporter, other, empty, survivor]) {
  await c('DELETE', '/account', { password: c === alice ? 'a brand new password' : PASSWORD, confirmation: 'DELETE' });
}

for (const s of servers) s.kill();
await prisma.$disconnect();
fs.rmSync(uploadDir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

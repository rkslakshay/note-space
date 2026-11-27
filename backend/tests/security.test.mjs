// Security and edge-case tests. Needs two running API instances:
//   AUTH_RATE_LIMIT=1000 npm start                             (port 4000; the suites register many users)
//   PORT=4100 TRUST_PROXY=1 AUTH_RATE_LIMIT=3 UPLOAD_QUOTA_MB=0.02 npm start (tiny limits for rate-limit/quota tests)
import 'dotenv/config';
import jwt from 'jsonwebtoken';

const BASE = process.env.API_URL || 'http://localhost:4000/api';
const LIMITED = process.env.LIMITED_API_URL || 'http://localhost:4100/api';
const ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const SECRET = process.env.JWT_SECRET;
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };

function client(base = BASE) {
  const c = async (method, path, body, opts = {}) => {
    const headers = { ...(c.headers || {}), ...(opts.headers || {}) };
    if (c.cookie && !opts.noCookie) headers.cookie = c.cookie;
    const isForm = body instanceof FormData;
    if (body && !isForm && typeof body !== 'string') headers['content-type'] = 'application/json';
    if (typeof body === 'string') headers['content-type'] = 'application/json';
    const res = await fetch(base + path, {
      method, headers, body: isForm || typeof body === 'string' ? body : body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set && !opts.keepCookie) c.cookie = set.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data, headers: res.headers, redirected: res.redirected, url: res.url };
  };
  return c;
}

const stamp = Date.now();
const pdf = (bytes, name = 'doc.pdf') => {
  const form = new FormData();
  form.append('file', new Blob([Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(bytes)])], { type: 'application/pdf' }), name);
  return form;
};
const a = client(), b = client();
await a('POST', '/auth/register', { name: 'Alice', email: `sa${stamp}@t.dev`, password: 'password123' });
await b('POST', '/auth/register', { name: 'Bob', email: `sb${stamp}@t.dev`, password: 'password123' });
const me = await a('GET', '/auth/me');
const aliceId = me.data.user.id;

// --- JWT handling ---
const forge = (payload, opts) => `ns_token=${jwt.sign(payload, SECRET, opts)}`;
const withCookie = (cookie) => fetch(`${BASE}/notes`, { headers: { cookie } }).then((r) => r.status);
ok(await withCookie(forge({ sub: aliceId }, { expiresIn: '1h', jwtid: 'x' })) === 200, 'valid forged-with-secret token works (sanity)');
ok(await withCookie(forge({ sub: aliceId }, { expiresIn: '1h' })) === 401, 'token without jti rejected');
ok(await withCookie(forge({ sub: aliceId }, { expiresIn: -10, jwtid: 'x' })) === 401, 'expired token rejected');
ok(await withCookie(forge({ sub: aliceId }, { expiresIn: '1h', jwtid: 'x', algorithm: 'HS512' })) === 401, 'non-HS256 algorithm rejected');
const unsigned = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: aliceId, jti: 'x' })).toString('base64url')}.`;
ok(await withCookie(`ns_token=${unsigned}`) === 401, 'alg=none token rejected');
const [h, , s] = a.cookie.slice('ns_token='.length).split('.');
const tampered = `${h}.${Buffer.from(JSON.stringify({ sub: 'someone-else', jti: 'y', exp: 9999999999 })).toString('base64url')}.${s}`;
ok(await withCookie(`ns_token=${tampered}`) === 401, 'tampered payload rejected');

// Logout revokes the token server-side.
const c = client();
await c('POST', '/auth/login', { email: `sa${stamp}@t.dev`, password: 'password123' });
const stolen = c.cookie;
ok(await withCookie(stolen) === 200, 'fresh login token works');
await c('POST', '/auth/logout', null, { keepCookie: true });
ok(await withCookie(stolen) === 401, 'token rejected after logout (revoked)');
ok((await a('GET', '/auth/me')).status === 200, 'other sessions unaffected by logout');

// --- Passwords ---
let r = await client()('POST', '/auth/register', { name: 'X', email: `long${stamp}@t.dev`, password: 'é'.repeat(37) });
ok(r.status === 400 && /72 bytes/.test(r.data.error), 'password over 72 bytes rejected');
r = await client()('POST', '/auth/login', { email: `nobody${stamp}@t.dev`, password: 'whatever1' });
ok(r.status === 401 && r.data.error === 'Invalid email or password', 'unknown email gives generic error');

// --- CSRF / CORS / headers ---
r = await a('POST', '/notes', { title: 'csrf' }, { headers: { origin: 'https://evil.example' } });
ok(r.status === 403, 'cross-origin POST blocked');
r = await a('DELETE', '/notes/trash', null, { headers: { origin: 'https://evil.example' } });
ok(r.status === 403, 'cross-origin DELETE blocked');
r = await a('POST', '/notes', { title: 'same origin' }, { headers: { origin: ORIGIN } });
ok(r.status === 201, 'same-origin POST allowed');
r = await a('GET', '/notes', null, { headers: { origin: 'https://evil.example' } });
ok(r.status === 200 && r.headers.get('access-control-allow-origin') !== 'https://evil.example', 'no CORS grant for foreign origin');
r = await a('GET', '/notes', null, { headers: { origin: ORIGIN } });
ok(r.headers.get('access-control-allow-origin') === ORIGIN && r.headers.get('access-control-allow-credentials') === 'true', 'CORS grant for app origin');
ok(r.headers.get('x-content-type-options') === 'nosniff' && r.headers.get('x-frame-options') === 'DENY', 'security headers set');
ok(!r.headers.get('x-powered-by'), 'x-powered-by hidden');
r = await client()('POST', '/auth/login', { email: `sa${stamp}@t.dev`, password: 'password123' });
const setCookie = r.headers.get('set-cookie') || '';
ok(/HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie) && /Path=\//.test(setCookie), 'cookie is HttpOnly + SameSite=Lax');

// --- Injection / validation / error leakage ---
r = await a('POST', '/notes', { title: 'Findme', content: '<p>100% sure_thing</p>' });
const findme = r.data.note;
r = await b('GET', `/notes?q=${encodeURIComponent("' OR 1=1 --")}`);
ok(r.status === 200 && r.data.notes.length === 0, 'SQL-injection-style search is inert');
r = await b('GET', '/notes?q=%25');
ok(r.status === 200 && r.data.notes.length === 0, "LIKE wildcard '%' does not match other users' notes");
r = await a('GET', '/notes?q=%25');
ok(r.data.notes.length === 1 && r.data.notes[0].id === findme.id, "'%' is matched literally, not as a wildcard");
r = await a('GET', '/notes?q=_');
ok(r.data.notes.length === 1, "'_' is matched literally");
r = await a('GET', `/notes?q=${encodeURIComponent('\\')}`);
ok(r.status === 200 && r.data.notes.length === 0, 'backslash in search is handled');
r = await a('POST', '/notes', '{"title": broken');
ok(r.status === 400 && r.data.error === 'Malformed JSON body', 'malformed JSON gives clean 400');
r = await a('GET', '/notes?view=hacked');
ok(r.status === 400, 'invalid enum rejected');
r = await a('GET', '/notes?limit=100000');
ok(r.status === 400, 'oversized page rejected');
r = await a('PATCH', `/notes/${findme.id}`, { title: 'x'.repeat(201) });
ok(r.status === 400, 'over-long title rejected');

// --- IDOR across every resource ---
const folder = (await a('POST', '/folders', { name: 'Private' })).data.folder;
const tag = (await a('POST', '/tags', { name: 'secret' })).data.tag;
await a('PATCH', `/notes/${findme.id}`, { folderId: folder.id, tagIds: [tag.id] });
const att = (await a('POST', `/notes/${findme.id}/attachments`, pdf(100))).data.attachment;
ok((await b('GET', `/notes?folderId=${folder.id}`)).data.notes.length === 0, "bob can't list alice's folder");
ok((await b('GET', `/notes?tagId=${tag.id}`)).data.notes.length === 0, "bob can't list alice's tag");
ok((await b('PATCH', `/tags/${tag.id}`, { name: 'pwned' })).status === 404, "bob can't rename alice's tag");
ok((await b('DELETE', `/tags/${tag.id}`)).status === 404, "bob can't delete alice's tag");
ok((await b('DELETE', `/folders/${folder.id}`)).status === 404, "bob can't delete alice's folder");
ok((await b('DELETE', `/attachments/${att.id}`)).status === 404, "bob can't delete alice's attachment");
ok((await b('POST', `/notes/${findme.id}/restore`)).status === 404, "bob can't restore alice's note");
ok((await b('DELETE', `/notes/${findme.id}/permanent`)).status === 404, "bob can't hard-delete alice's note");
ok((await b('GET', '/tags')).data.tags.length === 0 && (await b('GET', '/folders')).data.folders.length === 0, "bob's lists exclude alice's data");
ok((await b('GET', '/dashboard')).data.stats.notes === 0, "bob's dashboard excludes alice's notes");
r = await b('POST', '/folders', { name: 'Mine', userId: aliceId });
ok(r.status === 201 && (await a('GET', '/folders')).data.folders.every((f) => f.name !== 'Mine'), 'userId in body ignored (mass assignment)');
r = await a('GET', `/notes/${findme.id}`);
ok(r.data.note.tags.length === 1 && r.data.note.attachments.length === 1, 'alice data intact after attacks');

// --- Uploads ---
r = await a('GET', `/attachments/${att.id}/file`);
if (r.redirected) {
  // Object storage (STORAGE_DRIVER=supabase): the API checked ownership, then handed out a signed URL.
  ok(new URL(r.url).searchParams.has('token') && !r.url.includes('/api/'), 'attachments served through a signed, expiring storage URL');
  ok(r.status === 200, 'signed URL serves the file');
} else {
  ok(r.headers.get('cache-control') === 'private, no-cache', 'attachments revalidated, not cached blindly');
  ok(/^inline; filename\*=UTF-8''/.test(r.headers.get('content-disposition')), 'content-disposition encoded');
}
r = await a('POST', `/notes/${findme.id}/attachments`, pdf(10, 'résumé.pdf'));
ok(r.status === 201 && r.data.attachment.originalName === 'résumé.pdf', 'UTF-8 filename kept');
r = await a('POST', `/notes/${findme.id}/attachments`, pdf(10, 'bad\u0007name.pdf'));
ok(r.status === 400, 'malformed multipart header gives 400, not 500');
r = await a('POST', `/notes/${findme.id}/attachments`, pdf(10, '../../etc/passwd.pdf'));
ok(r.status === 201 && r.data.attachment.originalName === 'passwd.pdf', 'path components stripped from filename');
const svg = new FormData(); svg.append('file', new Blob(['<svg onload="alert(1)"/>'], { type: 'image/svg+xml' }), 'x.svg');
ok((await a('POST', `/notes/${findme.id}/attachments`, svg)).status === 400, 'SVG rejected');
const html = new FormData(); html.append('file', new Blob(['GIF89a<script>alert(1)</script>'], { type: 'text/html' }), 'x.html');
ok((await a('POST', `/notes/${findme.id}/attachments`, html)).status === 400, 'HTML rejected even with image magic bytes');
const two = pdf(10); two.append('file', new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), 'b.pdf');
ok((await a('POST', `/notes/${findme.id}/attachments`, two)).status === 400, 'multiple files rejected');

// --- Reliability edge cases ---
r = await a('PATCH', `/notes/${findme.id}`, { tagIds: [tag.id, tag.id, tag.id] });
ok(r.status === 200 && r.data.note.tags.length === 1, 'duplicate tagIds de-duplicated');
const [t1, t2] = await Promise.all([
  a('PATCH', `/notes/${findme.id}`, { tagIds: [tag.id] }),
  a('PATCH', `/notes/${findme.id}`, { tagIds: [tag.id] }),
]);
ok(t1.status === 200 && t2.status === 200, 'concurrent tag updates both succeed');
const before = (await a('GET', `/notes/${findme.id}`)).data.note;
r = await a('PATCH', `/notes/${findme.id}`, {});
ok(r.status === 200 && r.data.note.revision === before.revision && r.data.note.updatedAt === before.updatedAt, 'empty PATCH is a no-op');
const saves = await Promise.all([0, 1, 2, 3].map((i) =>
  a('PATCH', `/notes/${findme.id}`, { title: `race ${i}`, content: `<p>${i}</p>`, baseRevision: before.revision })));
ok(saves.filter((x) => x.status === 200).length === 1 && saves.filter((x) => x.status === 409).length === 3, 'concurrent saves on same revision: exactly one wins');
await a('DELETE', `/notes/${findme.id}`);
ok((await a('PATCH', `/notes/${findme.id}`, { isPinned: true })).status === 409, 'metadata change on trashed note rejected');
ok((await a('POST', `/notes/${findme.id}/attachments`, pdf(10))).status === 409, 'upload to trashed note rejected');
await a('POST', `/notes/${findme.id}/restore`);

// Pagination
const p = client();
await p('POST', '/auth/register', { name: 'Pager', email: `pg${stamp}@t.dev`, password: 'password123' });
for (let i = 0; i < 5; i++) await p('POST', '/notes', { title: `n${i}` });
const p1 = (await p('GET', '/notes?limit=2')).data;
const p2 = (await p('GET', '/notes?limit=2&offset=2')).data;
const p3 = (await p('GET', '/notes?limit=2&offset=4')).data;
const ids = [...p1.notes, ...p2.notes, ...p3.notes].map((n) => n.id);
ok(p1.hasMore && p2.hasMore && !p3.hasMore, 'hasMore flags correct');
ok(ids.length === 5 && new Set(ids).size === 5, 'pages cover all notes without duplicates');

// --- Rate limiting and quota (limited instance) ---
// Each run uses its own client IP (via the trusted proxy header) so the 15-minute window starts fresh.
const runIp = `10.${stamp % 250}.${Math.floor(stamp / 250) % 250}.${Math.floor(Math.random() * 250)}`;
const limited = () => Object.assign(client(LIMITED), { headers: { 'x-forwarded-for': runIp } });
const l = limited();
await l('POST', '/auth/register', { name: 'L', email: `rl${stamp}@t.dev`, password: 'password123' });
const attempts = [];
for (let i = 0; i < 4; i++) attempts.push(await limited()('POST', '/auth/login', { email: `rl${stamp}@t.dev`, password: 'wrong-pass' }));
ok(attempts.slice(0, 3).every((x) => x.status === 401) && attempts[3].status === 429, 'login rate limited after limit');
ok(Number(attempts[3].headers.get('retry-after')) > 0, 'Retry-After header sent');
const ln = (await l('POST', '/notes', { title: 'q' })).data.note;
ok((await l('POST', `/notes/${ln.id}/attachments`, pdf(12 * 1024))).status === 201, 'upload within quota');
r = await l('POST', `/notes/${ln.id}/attachments`, pdf(12 * 1024));
ok(r.status === 413 && /Storage limit/.test(r.data.error), 'upload over quota rejected');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

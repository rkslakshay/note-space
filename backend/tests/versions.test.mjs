// Version history tests. Needs two running API instances on the same database:
//   AUTH_RATE_LIMIT=1000 npm start                                                         (port 4000, defaults)
//   PORT=4200 AUTH_RATE_LIMIT=1000 VERSION_INTERVAL_MINUTES=0 VERSION_RETENTION=5 npm start (every change snapshots)
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://localhost:4000/api';
const EVERY = process.env.VERSION_API_URL || 'http://localhost:4200/api';
const RETENTION = Number(process.env.TEST_VERSION_RETENTION || 5);
const prisma = new PrismaClient();
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };

function client(base) {
  const c = async (method, path, body) => {
    const headers = {};
    if (c.cookie) headers.cookie = c.cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) c.cookie = set.split(';')[0];
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
    return { status: res.status, data };
  };
  return c;
}
// The same session cookie works on both instances (same database and JWT secret).
const pair = (c) => { const e = client(EVERY); e.cookie = c.cookie; return e; };

const stamp = Date.now();
const alice = client(BASE), bob = client(BASE);
await alice('POST', '/auth/register', { name: 'Alice', email: `va${stamp}@t.dev`, password: 'password123' });
await bob('POST', '/auth/register', { name: 'Bob', email: `vb${stamp}@t.dev`, password: 'password123' });
const a = pair(alice), b = pair(bob);

const save = async (c, note, title, content) => {
  const r = await c('PATCH', `/notes/${note.id}`, { title, content, baseRevision: note.revision });
  if (r.status === 200) Object.assign(note, r.data.note);
  return r;
};
const versionsOf = async (c, id) => (await c('GET', `/notes/${id}/versions`)).data?.versions;

// --- Snapshot creation and duplicates (every-change instance) ---
const A = '<h2>Plan</h2><p>Version <strong>A</strong></p><ul data-type="taskList"><li data-checked="true" data-type="taskItem"><p>done</p></li></ul>';
let note = (await a('POST', '/notes', { title: 'Title A', content: A })).data.note;
ok((await versionsOf(a, note.id)).length === 0, 'new note has no versions');

let r = await save(a, note, 'Title B', '<p>Version B</p>');
let v = await versionsOf(a, note.id);
ok(r.status === 200 && v.length === 1 && v[0].title === 'Title A', 'content change snapshots the previous state');
ok(v[0].excerpt.includes('Version A') && v[0].content === undefined, 'list returns excerpt, not full content');
ok(v[0].words === 4, 'list includes word count');
ok(typeof v[0].id === 'string' && !Number.isNaN(Date.parse(v[0].createdAt)), 'version has id and timestamp');
r = await a('GET', `/notes/${note.id}/versions/${v[0].id}`);
ok(r.status === 200 && r.data.version.content === A && r.data.version.title === 'Title A' && r.data.version.noteId === note.id, 'version keeps full title and rich-text HTML exactly');

await save(a, note, 'Title B', '<p>Version B</p>');
await save(a, note, 'Title B', '<p>Version B</p>');
ok((await versionsOf(a, note.id)).length === 1, 'saving identical content creates no versions');

await a('PATCH', `/notes/${note.id}`, { isPinned: true });
await a('PATCH', `/notes/${note.id}`, { isArchived: false, tagIds: [] });
ok((await versionsOf(a, note.id)).length === 1, 'metadata-only changes create no versions');

await save(a, note, 'Title C', '<p>Version C</p>');
v = await versionsOf(a, note.id);
ok(v.length === 2 && v[0].title === 'Title B' && v[1].title === 'Title A', 'versions listed newest first');

const blank = (await a('POST', '/notes', {})).data.note;
await save(a, blank, 'First words', '<p>hello</p>');
ok((await versionsOf(a, blank.id)).length === 0, 'blank initial state is not snapshotted');

// Restoring back and forth must not create duplicate history entries.
const dup = (await a('POST', '/notes', { title: 'D1', content: '<p>1</p>' })).data.note;
await save(a, dup, 'D2', '<p>2</p>'); // versions: D1
await save(a, dup, 'D1', '<p>1</p>'); // previous D2 -> versions: D2, D1
await save(a, dup, 'D1', '<p>1b</p>'); // previous D1 differs from latest (D2) -> D1, D2, D1
v = await versionsOf(a, dup.id);
ok(v.length === 3 && v[0].title === 'D1' && v[1].title === 'D2', 'snapshots record each distinct previous state');

// --- Interval: continuous editing on the default instance keeps one snapshot ---
const session = (await alice('POST', '/notes', { title: 'Draft', content: '<p>start</p>' })).data.note;
for (let i = 1; i <= 4; i++) await save(alice, session, 'Draft', `<p>edit ${i}</p>`);
v = await versionsOf(alice, session.id);
ok(v.length === 1 && v[0].excerpt === 'start', 'rapid auto-saves keep only the pre-session state');

// --- Restore ---
note.revision = (await a('GET', `/notes/${note.id}`)).data.note.revision;
v = await versionsOf(a, note.id);
const vA = v.find((x) => x.title === 'Title A');
const before = (await a('GET', `/notes/${note.id}`)).data.note;
r = await a('POST', `/notes/${note.id}/versions/${vA.id}/restore`, { baseRevision: before.revision });
ok(r.status === 200 && r.data.note.title === 'Title A' && r.data.note.content === A, 'restore brings back old title and content');
ok(r.data.note.revision === before.revision + 1, 'restore bumps the revision');
v = await versionsOf(a, note.id);
ok(v.length === 3 && v[0].title === 'Title C', 'current state preserved as a version before restoring');
r = await a('GET', `/notes?q=${encodeURIComponent('Version A')}`);
ok(r.data.notes.some((n) => n.id === note.id), 'search text updated after restore');
const afterRestore = r.data.notes.find((n) => n.id === note.id);
ok(afterRestore && afterRestore.isPinned === true, 'restore keeps metadata (pin)');

r = await a('POST', `/notes/${note.id}/versions/${vA.id}/restore`, { baseRevision: before.revision });
ok(r.status === 409, 'restore with stale revision is rejected');
const current = (await a('GET', `/notes/${note.id}`)).data.note;
ok(current.revision === before.revision + 1 && (await versionsOf(a, note.id)).length === 3, 'rejected restore changes nothing');

r = await a('POST', `/notes/${note.id}/versions/${vA.id}/restore`, { baseRevision: current.revision });
ok(r.status === 200 && r.data.note.revision === current.revision && (await versionsOf(a, note.id)).length === 3, 'restoring the version identical to the note is a no-op');

r = await save(a, current, 'After restore', '<p>edited</p>');
ok(r.status === 200, 'editing continues normally after a restore');

// --- Concurrency ---
const cur = (await a('GET', `/notes/${note.id}`)).data.note;
const vB = (await versionsOf(a, note.id)).find((x) => x.title === 'Title B');
const [r1, r2] = await Promise.all([
  a('POST', `/notes/${note.id}/versions/${vA.id}/restore`, { baseRevision: cur.revision }),
  a('POST', `/notes/${note.id}/versions/${vB.id}/restore`, { baseRevision: cur.revision }),
]);
ok([r1.status, r2.status].sort().join() === '200,409', `two concurrent restores: exactly one wins (got ${r1.status},${r2.status} ${JSON.stringify(r1.data?.error || r2.data?.error)})`);
const cur2 = (await a('GET', `/notes/${note.id}`)).data.note;
const [s1, s2] = await Promise.all([
  a('PATCH', `/notes/${note.id}`, { title: 'Typed', content: '<p>typed</p>', baseRevision: cur2.revision }),
  a('POST', `/notes/${note.id}/versions/${vB.id}/restore`, { baseRevision: cur2.revision }),
]);
ok([s1.status, s2.status].sort().join() === '200,409', 'concurrent auto-save and restore: exactly one wins');
const final = (await a('GET', `/notes/${note.id}`)).data.note;
ok(final.revision === cur2.revision + 1, 'only one write applied');
const winner = s1.status === 200 ? { title: 'Typed' } : { title: 'Title B' };
ok(final.title === winner.title, 'the winning write is what is stored');
r = await a('PATCH', `/notes/${note.id}`, { title: 'late', content: '<p>late</p>', baseRevision: cur2.revision });
ok(r.status === 409, 'auto-save based on a pre-restore revision is rejected');

// Repeated three-way races (two restores + an auto-save on the same revision). Safety rule: never more
// than one winner, and the revision moves exactly once per winner. Losers must get a clean 409/503.
const raceResults = [];
for (let round = 0; round < 15; round++) {
  const base = (await a('GET', `/notes/${note.id}`)).data.note;
  const hist = (await versionsOf(a, note.id)).filter((x) => x.title !== base.title);
  const res = await Promise.all([
    a('POST', `/notes/${note.id}/versions/${hist[0].id}/restore`, { baseRevision: base.revision }),
    a('POST', `/notes/${note.id}/versions/${hist[1].id}/restore`, { baseRevision: base.revision }),
    a('PATCH', `/notes/${note.id}`, { title: `Race ${round}`, content: `<p>race ${round}</p>`, baseRevision: base.revision }),
  ]);
  const after = (await a('GET', `/notes/${note.id}`)).data.note;
  const wins = res.filter((x) => x.status === 200).length;
  raceResults.push({ statuses: res.map((x) => x.status).join(','), wins, bump: after.revision - base.revision });
}
ok(raceResults.every((x) => x.wins <= 1 && x.bump === x.wins), `races never apply more than one write (${JSON.stringify(raceResults.filter((x) => x.wins > 1 || x.bump !== x.wins))})`);
ok(raceResults.every((x) => x.statuses.split(',').every((s) => ['200', '409', '503'].includes(s))), 'race losers get 409 (or 503 retry), never an error');
ok(raceResults.filter((x) => x.wins === 1).length === raceResults.length, `every race had exactly one winner (${raceResults.map((x) => x.statuses).join(' | ')})`);

// --- Isolation, auth and validation ---
const vid = (await versionsOf(a, note.id))[0].id;
ok((await b('GET', `/notes/${note.id}/versions`)).status === 404, "bob can't list alice's history");
ok((await b('GET', `/notes/${note.id}/versions/${vid}`)).status === 404, "bob can't read alice's version");
ok((await b('POST', `/notes/${note.id}/versions/${vid}/restore`, { baseRevision: final.revision })).status === 404, "bob can't restore alice's version");
const bobNote = (await b('POST', '/notes', { title: 'Bob', content: '<p>bob</p>' })).data.note;
ok((await b('GET', `/notes/${bobNote.id}/versions/${vid}`)).status === 404, "alice's version not reachable through bob's note");
ok((await b('POST', `/notes/${bobNote.id}/versions/${vid}/restore`, { baseRevision: bobNote.revision })).status === 404, "alice's version can't be restored into bob's note");
ok((await b('GET', '/notes/' + bobNote.id)).data.note.title === 'Bob', "bob's note untouched");
const other = (await a('POST', '/notes', { title: 'Other', content: '<p>o</p>' })).data.note;
ok((await a('POST', `/notes/${other.id}/versions/${vid}/restore`, { baseRevision: other.revision })).status === 404, 'version of another note (same user) is rejected');

const anon = client(BASE);
ok((await anon('GET', `/notes/${note.id}/versions`)).status === 401, 'unauthenticated list rejected');
ok((await anon('GET', `/notes/${note.id}/versions/${vid}`)).status === 401, 'unauthenticated read rejected');
ok((await anon('POST', `/notes/${note.id}/versions/${vid}/restore`, { baseRevision: 0 })).status === 401, 'unauthenticated restore rejected');

ok((await a('GET', '/notes/not-a-uuid/versions')).status === 400, 'invalid note id rejected');
ok((await a('GET', `/notes/${note.id}/versions/not-a-uuid`)).status === 400, 'invalid version id rejected');
ok((await a('GET', `/notes/${note.id}/versions/${crypto.randomUUID()}`)).status === 404, 'unknown version is 404');
ok((await a('POST', `/notes/${note.id}/versions/${vid}/restore`, {})).status === 400, 'restore without baseRevision rejected');
ok((await a('POST', `/notes/${note.id}/versions/${vid}/restore`, { baseRevision: '3' })).status === 400, 'non-numeric baseRevision rejected');
ok((await a('POST', `/notes/${note.id}/versions/${vid}/restore`, { baseRevision: -1 })).status === 400, 'negative baseRevision rejected');
ok((await a('POST', `/notes/${note.id}/versions/${vid}/restore`, '{bad json')).status === 400, 'malformed JSON rejected');

// --- Retention ---
const keep = (await a('POST', '/notes', { title: 'R0', content: '<p>r0</p>' })).data.note;
const neighbour = (await a('POST', '/notes', { title: 'N0', content: '<p>n0</p>' })).data.note;
await save(a, neighbour, 'N1', '<p>n1</p>');
for (let i = 1; i <= RETENTION + 3; i++) await save(a, keep, `R${i}`, `<p>r${i}</p>`);
v = await versionsOf(a, keep.id);
ok(v.length === RETENTION, `retention keeps ${RETENTION} versions`);
ok(v[0].title === `R${RETENTION + 2}` && v[RETENTION - 1].title === 'R3', 'retention drops the oldest versions');
ok((await a('GET', `/notes/${keep.id}`)).data.note.title === `R${RETENTION + 3}`, 'retention never touches the current note');
ok((await versionsOf(a, neighbour.id)).length === 1, "retention doesn't touch other notes' history");
ok((await versionsOf(b, bobNote.id)).length === 0 && (await b('GET', `/notes/${bobNote.id}`)).status === 200, "retention doesn't touch other users");

// --- Trash and permanent delete ---
const historyBefore = (await versionsOf(a, keep.id)).length;
await a('DELETE', `/notes/${keep.id}`);
r = await a('GET', `/notes/${keep.id}/versions`);
ok(r.status === 200 && r.data.versions.length === historyBefore, 'history survives moving to Trash');
const trashed = (await a('GET', `/notes/${keep.id}`)).data.note;
r = await a('POST', `/notes/${keep.id}/versions/${r.data.versions[0].id}/restore`, { baseRevision: trashed.revision });
ok(r.status === 409, "can't restore a version while the note is in Trash");
r = await a('PATCH', `/notes/${keep.id}`, { title: 'x', content: '<p>x</p>', baseRevision: trashed.revision });
ok(r.status === 409, 'trashed note still rejects edits');
await a('POST', `/notes/${keep.id}/restore`);
ok((await versionsOf(a, keep.id)).length === historyBefore, 'history intact after restoring from Trash');

await a('DELETE', `/notes/${keep.id}`);
await a('DELETE', `/notes/${keep.id}/permanent`);
ok((await a('GET', `/notes/${keep.id}/versions`)).status === 404, 'history endpoint 404 after permanent delete');
ok(await prisma.noteVersion.count({ where: { noteId: keep.id } }) === 0, 'versions removed from the database with the note');
ok((await versionsOf(a, neighbour.id)).length === 1, "other notes' history unaffected by deletion");

// Database-level guarantee: a version can't point at a note owned by someone else.
const bobId = (await b('GET', '/auth/me')).data.user.id;
let fkRejected = false;
try { await prisma.noteVersion.create({ data: { noteId: note.id, userId: bobId, title: 'x', content: '' } }); } catch { fkRejected = true; }
ok(fkRejected, 'database rejects a version whose owner differs from the note owner');

await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

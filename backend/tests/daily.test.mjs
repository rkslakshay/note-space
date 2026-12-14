// Daily notes against a running development backend:
//   API_URL=http://localhost:4000/api npm run test:daily
// Creates two throwaway @t.dev accounts (remove them with npm run cleanup:test-data).
const BASE = process.env.API_URL || 'http://localhost:4000/api';
const ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };

function client() {
  const c = async (method, path, body) => {
    const headers = { origin: ORIGIN };
    if (c.cookie) headers.cookie = c.cookie;
    if (body) headers['content-type'] = 'application/json';
    const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set?.startsWith('ns_token=')) c.cookie = set.split(';')[0];
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
    return { status: res.status, data };
  };
  return c;
}

const stamp = Date.now();
const a = client(), b = client(), anon = client();
await a('POST', '/auth/register', { name: 'Daily A', email: `dailya${stamp}@t.dev`, password: 'password123' });
await b('POST', '/auth/register', { name: 'Daily B', email: `dailyb${stamp}@t.dev`, password: 'password123' });

let r = await anon('POST', '/notes/daily', { date: '2026-12-08' });
ok(r.status === 401, 'daily notes need a session');

r = await a('POST', '/notes/daily', { date: '2026-12-08' });
ok(r.status === 201 && r.data.created === true, 'first open creates the note');
const first = r.data.note;
ok(first.title === 'Tuesday, 8 December 2026', `title names the day (${first.title})`);
ok(first.dailyDate?.startsWith('2026-12-08'), 'note carries its date');
r = await a('POST', '/notes/daily', { date: '2026-12-08' });
ok(r.status === 200 && r.data.note.id === first.id && r.data.created === false, 'reopening returns the same note');

// Five simultaneous first opens of another day give one note.
const results = await Promise.all(Array.from({ length: 5 }, () => a('POST', '/notes/daily', { date: '2026-12-09' })));
ok(results.every((x) => x.status === 200 || x.status === 201), 'concurrent opens all succeed');
ok(new Set(results.map((x) => x.data.note.id)).size === 1, 'concurrent opens of a new day create exactly one note');
ok(results.filter((x) => x.data.created).length === 1, 'exactly one request reports creating it');

for (const bad of ['2026-02-30', '2026-13-01', '26-12-08', '2026-12-8', 'today', '1899-12-31', '2200-01-01', '']) {
  r = await a('POST', '/notes/daily', { date: bad });
  ok(r.status === 400, `invalid date "${bad}" refused (got ${r.status})`);
}
r = await a('POST', '/notes/daily', { date: '2028-02-29' });
ok(r.status === 201, 'leap day accepted');

// Range listing.
r = await a('GET', '/notes/daily?from=2026-12-01&to=2026-12-31');
ok(r.status === 200 && r.data.days.map((d) => d.date).join() === '2026-12-08,2026-12-09', `range lists the two December days (${r.data?.days?.map((d) => d.date)})`);
r = await a('GET', '/notes/daily?from=2026-12-31&to=2026-12-01');
ok(r.status === 400, 'reversed range refused');
r = await a('GET', '/notes/daily?from=2020-01-01&to=2026-12-31');
ok(r.status === 400, 'ranges over a year refused');

// Isolation: B's day is B's own; B can't see A's.
r = await b('POST', '/notes/daily', { date: '2026-12-08' });
ok(r.status === 201 && r.data.note.id !== first.id, "another user's note for the same day is separate");
r = await b('GET', '/notes/daily?from=2026-12-01&to=2026-12-31');
ok(r.data.days.length === 1, "a user's calendar never lists someone else's days");
r = await b('GET', `/notes/${first.id}`);
ok(r.status === 404, "a user can't open another user's daily note");

// Trash: the day's note is returned (to be restored), not duplicated, and leaves the calendar.
await a('DELETE', `/notes/${first.id}`);
r = await a('GET', '/notes/daily?from=2026-12-01&to=2026-12-31');
ok(!r.data.days.some((d) => d.id === first.id), 'a trashed daily note leaves the calendar');
r = await a('POST', '/notes/daily', { date: '2026-12-08' });
ok(r.status === 200 && r.data.note.id === first.id && r.data.note.deletedAt, 'opening the day returns the trashed note (no duplicate)');

// Daily notes are ordinary notes otherwise.
r = await a('PATCH', `/notes/${results[0].data.note.id}`, { content: '<p>Wrote today</p>', baseRevision: 0 });
ok(r.status === 200, 'daily notes save like any note');
r = await a('GET', '/notes?q=Wrote');
ok(r.data.notes.some((n) => n.dailyDate), 'daily notes appear in search, with their date');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

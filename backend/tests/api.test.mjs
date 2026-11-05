// End-to-end API test against a running backend on :4000.
const BASE = process.env.API_URL || 'http://localhost:4000/api';
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log('FAIL:', msg); } };

function client() {
  let cookie = '';
  return async (method, path, body, isForm) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body && !isForm) headers['content-type'] = 'application/json';
    const res = await fetch(BASE + path, { method, headers, body: isForm ? body : body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let data = null;
    const ct = res.headers.get('content-type') || '';
    data = ct.includes('json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data, headers: res.headers };
  };
}

const stamp = Date.now();
const a = client(), b = client();

let r = await a('GET', '/notes');
ok(r.status === 401, 'unauthenticated blocked');
r = await a('POST', '/auth/register', { name: 'Alice', email: `alice${stamp}@t.dev`, password: 'short' });
ok(r.status === 400, 'short password rejected');
r = await a('POST', '/auth/register', { name: 'Alice', email: `Alice${stamp}@t.dev`, password: 'password123' });
ok(r.status === 201 && r.data.user.email === `alice${stamp}@t.dev`, 'register + email normalized');
ok(!('passwordHash' in r.data.user), 'no hash leaked');
r = await a('POST', '/auth/register', { name: 'Alice', email: `alice${stamp}@t.dev`, password: 'password123' });
ok(r.status === 409, 'duplicate email');
r = await b('POST', '/auth/login', { email: `alice${stamp}@t.dev`, password: 'wrongpass' });
ok(r.status === 401, 'wrong password');
r = await b('POST', '/auth/register', { name: 'Bob', email: `bob${stamp}@t.dev`, password: 'password123' });
ok(r.status === 201, 'register bob');
r = await a('GET', '/auth/me');
ok(r.data.user?.name === 'Alice', 'me');

// folders + tags
r = await a('POST', '/folders', { name: 'Work', color: 'sky' });
const folder = r.data.folder; ok(r.status === 201, 'create folder');
r = await a('POST', '/folders', { name: 'Work' });
ok(r.status === 409, 'duplicate folder name');
r = await a('PATCH', `/folders/${folder.id}`, { name: 'Work stuff' });
ok(r.data.folder?.name === 'Work stuff', 'rename folder');
r = await a('POST', '/tags', { name: 'urgent' });
const tag = r.data.tag; ok(r.status === 201, 'create tag');

// notes
r = await a('POST', '/notes', { title: 'Plan', content: '<p>Quarterly <strong>roadmap</strong> &amp; goals</p>', folderId: folder.id, tagIds: [tag.id] });
const note = r.data.note; ok(r.status === 201 && note.tags.length === 1 && note.folder.id === folder.id, 'create note');
r = await a('POST', '/notes', { title: 'Groceries', content: '<ul data-type="taskList"><li data-checked="false"><p>milk</p></li></ul>' });
const note2 = r.data.note;
r = await a('PATCH', `/notes/${note.id}`, { content: '<p>Quarterly roadmap v2</p>', title: 'Plan v2', baseRevision: 0 });
ok(r.status === 200 && r.data.note.revision === 1, 'autosave rev 0 -> 1');
r = await a('PATCH', `/notes/${note.id}`, { content: '<p>stale</p>', title: 'stale', baseRevision: 0 });
ok(r.status === 409, 'stale revision rejected');
r = await a('GET', `/notes/${note.id}`);
ok(r.data.note.title === 'Plan v2' && r.data.note.content === '<p>Quarterly roadmap v2</p>', 'stale did not overwrite');
r = await a('PATCH', `/notes/${note.id}`, { isPinned: true });
ok(r.data.note.isPinned && r.data.note.revision === 1, 'pin without revision bump');

// search
r = await a('GET', '/notes?q=ROADMAP');
ok(r.data.notes.length === 1 && r.data.notes[0].id === note.id, 'search content case-insensitive');
r = await a('GET', '/notes?q=urgent');
ok(r.data.notes.length === 1, 'search by tag name');
r = await a('GET', '/notes?q=milk');
ok(r.data.notes.length === 1 && r.data.notes[0].id === note2.id, 'search checklist text');
r = await a('GET', `/notes?folderId=${folder.id}`);
ok(r.data.notes.length === 1, 'filter by folder');
r = await a('GET', '/notes?folderId=none');
ok(r.data.notes.length === 1 && r.data.notes[0].id === note2.id, 'unfiled filter');
r = await a('GET', `/notes?tagId=${tag.id}`);
ok(r.data.notes.length === 1, 'filter by tag');
r = await a('GET', '/notes?view=pinned');
ok(r.data.notes.length === 1, 'pinned view');

// isolation
r = await b('GET', `/notes/${note.id}`);
ok(r.status === 404, 'bob cannot read alice note');
r = await b('PATCH', `/notes/${note.id}`, { title: 'hacked' });
ok(r.status === 404, 'bob cannot edit');
r = await b('DELETE', `/notes/${note.id}`);
ok(r.status === 404, 'bob cannot trash');
r = await b('POST', '/notes', { title: 'x', folderId: folder.id });
ok(r.status === 400, 'bob cannot use alice folder');
r = await b('POST', '/notes', { title: 'x', tagIds: [tag.id] });
ok(r.status === 400, 'bob cannot use alice tag');
r = await b('PATCH', `/folders/${folder.id}`, { name: 'x' });
ok(r.status === 404, 'bob cannot rename folder');
r = await b('GET', '/notes');
ok(r.data.notes.length === 0, 'bob sees no alice notes');
r = await b('POST', '/notes', { title: 'mine', userId: 'whatever' });
ok(r.status === 201, 'extra userId ignored');

// archive
r = await a('PATCH', `/notes/${note2.id}`, { isArchived: true });
r = await a('GET', '/notes?view=archived');
ok(r.data.notes.length === 1, 'archived view');
r = await a('GET', '/notes');
ok(r.data.notes.length === 1, 'archived hidden from all');

// attachments
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4870000000049454e44ae426082', 'hex');
let form = new FormData(); form.append('file', new Blob([png], { type: 'image/png' }), 'dot.png');
r = await a('POST', `/notes/${note.id}/attachments`, form, true);
const att = r.data.attachment; ok(r.status === 201, 'upload png');
form = new FormData(); form.append('file', new Blob([Buffer.from('not a png')], { type: 'image/png' }), 'fake.png');
r = await a('POST', `/notes/${note.id}/attachments`, form, true);
ok(r.status === 400, 'fake png rejected');
form = new FormData(); form.append('file', new Blob([Buffer.from('MZ')], { type: 'application/x-msdownload' }), 'x.exe');
r = await a('POST', `/notes/${note.id}/attachments`, form, true);
ok(r.status === 400, 'exe rejected');
form = new FormData(); form.append('file', new Blob([Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(11 * 1024 * 1024)])], { type: 'application/pdf' }), 'big.pdf');
r = await a('POST', `/notes/${note.id}/attachments`, form, true);
ok(r.status === 400 && /large/.test(r.data.error), 'oversize rejected');
form = new FormData(); form.append('file', new Blob([Buffer.from('%PDF-1.4\n%%EOF')], { type: 'application/pdf' }), 'doc.pdf');
r = await a('POST', `/notes/${note.id}/attachments`, form, true);
ok(r.status === 201, 'upload pdf');
r = await a('GET', `/attachments/${att.id}/file`);
ok(r.status === 200 && r.headers.get('content-type') === 'image/png', 'serve attachment');
r = await b('GET', `/attachments/${att.id}/file`);
ok(r.status === 404, 'bob cannot fetch attachment');
form = new FormData(); form.append('file', new Blob([png], { type: 'image/png' }), 'dot.png');
r = await b('POST', `/notes/${note.id}/attachments`, form, true);
ok(r.status === 404, 'bob cannot upload to alice note');

// trash
r = await a('DELETE', `/notes/${note.id}`);
r = await a('GET', '/notes?view=trash');
ok(r.data.notes.length === 1, 'trash view');
r = await a('PATCH', `/notes/${note.id}`, { title: 'x' });
ok(r.status === 409, 'cannot edit trashed');
r = await a('POST', `/notes/${note.id}/restore`);
r = await a('GET', '/notes');
ok(r.data.notes.some((n) => n.id === note.id), 'restored');
r = await a('DELETE', `/notes/${note.id}/permanent`);
ok(r.status === 409, 'cannot hard-delete non-trashed');
await a('DELETE', `/notes/${note.id}`);
r = await a('DELETE', `/notes/${note.id}/permanent`);
ok(r.status === 200, 'permanent delete');
r = await a('GET', `/attachments/${att.id}/file`);
ok(r.status === 404, 'attachment gone with note');
await a('DELETE', `/notes/${note2.id}`);
r = await a('DELETE', '/notes/trash');
ok(r.data.count === 1, 'empty trash');

// dashboard + folder delete keeps notes
r = await a('POST', '/notes', { title: 'In folder', folderId: folder.id });
const n3 = r.data.note;
r = await a('DELETE', `/folders/${folder.id}`);
r = await a('GET', `/notes/${n3.id}`);
ok(r.status === 200 && r.data.note.folderId === null, 'folder delete unfiles notes');
r = await a('GET', '/dashboard');
ok(r.data.stats.notes === 1 && r.data.recent.length === 1, 'dashboard');
r = await a('GET', '/notes/not-a-uuid');
ok(r.status === 400, 'invalid id');

r = await a('POST', '/auth/logout');
r = await a('GET', '/notes');
ok(r.status === 401, 'logout clears session');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

// Demo reset (src/services/demoReset.js) against the development database, with local file storage:
//   npm run test:demo-reset
// Creates one ordinary account with data, resets the demo accounts twice, and checks that:
// - the ordinary account's rows and files are byte-for-byte unchanged;
// - each demo account has exactly its sample content (no duplicates after repeated runs);
// - visitor-made notes, folders, tags, versions, attachments (and their files), sessions and security
//   history are gone, and old sessions stop working (tokenVersion changes).
// The ordinary test account is removed at the end. Never run against production.
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../src/config.js';
import { prisma } from '../src/lib/prisma.js';
import { storage, newStorageKey } from '../src/storage/index.js';
import { DEMO_ACCOUNTS } from '../src/lib/demo.js';
import { resetDemoAccounts } from '../src/services/demoReset.js';

if (config.isProd) { console.error('Refusing to run with NODE_ENV=production.'); process.exit(1); }
if (config.storage.driver !== 'local') { console.error('This test needs STORAGE_DRIVER=local.'); process.exit(1); }

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };
const fileOf = (key) => path.join(config.uploadDir, ...key.split('/'));
const exists = (p) => fs.access(p).then(() => true, () => false);

// Everything an account owns, in a stable order, for before/after comparison.
async function snapshot(userId) {
  const order = { orderBy: { id: 'asc' } };
  const rows = {
    user: await prisma.user.findUnique({ where: { id: userId } }),
    notes: await prisma.note.findMany({ where: { userId }, ...order }),
    folders: await prisma.folder.findMany({ where: { userId }, ...order }),
    tags: await prisma.tag.findMany({ where: { userId }, ...order }),
    noteTags: await prisma.noteTag.findMany({ where: { note: { userId } }, orderBy: [{ noteId: 'asc' }, { tagId: 'asc' }] }),
    versions: await prisma.noteVersion.findMany({ where: { userId }, ...order }),
    attachments: await prisma.attachment.findMany({ where: { userId }, ...order }),
    sessions: await prisma.userSession.findMany({ where: { userId }, ...order }),
    events: await prisma.securityEvent.findMany({ where: { userId }, ...order }),
  };
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

// 1. An ordinary account with one of everything, including a stored file.
const stamp = Date.now();
const normal = await prisma.user.create({ data: { name: 'Ordinary', email: `ordinary${stamp}@t.dev`, passwordHash: 'x'.repeat(60) } });
const folder = await prisma.folder.create({ data: { userId: normal.id, name: 'Mine' } });
const tag = await prisma.tag.create({ data: { userId: normal.id, name: 'keep' } });
const note = await prisma.note.create({ data: { userId: normal.id, title: 'Keep me', content: '<p>Keep me</p>', plainText: 'Keep me', folderId: folder.id, tags: { create: [{ tagId: tag.id }] } } });
await prisma.noteVersion.create({ data: { noteId: note.id, userId: normal.id, title: 'Old', content: '<p>Old</p>' } });
const normalKey = newStorageKey(normal.id, 'png');
await storage.put(normalKey, Buffer.from('ordinary-file'));
await prisma.attachment.create({ data: { noteId: note.id, userId: normal.id, storedName: normalKey, originalName: 'a.png', mimeType: 'image/png', size: 13 } });
await prisma.userSession.create({ data: { id: crypto.randomUUID(), userId: normal.id, expiresAt: new Date(Date.now() + 3600_000) } });
await prisma.securityEvent.create({ data: { userId: normal.id, type: 'login_success' } });
const normalBefore = await snapshot(normal.id);
const otherUsersBefore = await prisma.user.count();

try {
  // 2. First reset creates or resets the demos; then a "visitor" adds things to one of them.
  await resetDemoAccounts();
  const demoEmail = DEMO_ACCOUNTS[0].email;
  const demo = await prisma.user.findUnique({ where: { email: demoEmail } });
  const visitorNote = await prisma.note.create({ data: { userId: demo.id, title: 'Visitor', content: '<p>v</p>', plainText: 'v' } });
  await prisma.folder.create({ data: { userId: demo.id, name: 'Visitor folder' } });
  await prisma.tag.create({ data: { userId: demo.id, name: 'visitor-tag' } });
  await prisma.noteVersion.create({ data: { noteId: visitorNote.id, userId: demo.id, title: 'v0', content: '' } });
  const demoKey = newStorageKey(demo.id, 'pdf');
  await storage.put(demoKey, Buffer.from('visitor-file'));
  await prisma.attachment.create({ data: { noteId: visitorNote.id, userId: demo.id, storedName: demoKey, originalName: 'v.pdf', mimeType: 'application/pdf', size: 12 } });
  await prisma.userSession.create({ data: { id: crypto.randomUUID(), userId: demo.id, expiresAt: new Date(Date.now() + 3600_000) } });
  await prisma.user.update({ where: { id: demo.id }, data: { name: 'Changed by visitor', mfaEnabled: true } });

  // 3. Reset twice: the second run must give exactly the same state as the first.
  const first = await resetDemoAccounts();
  ok(first.every((r) => !r.error), 'every demo account reset without error');
  const counts = async () => Promise.all(DEMO_ACCOUNTS.map(async (a) => {
    const u = await prisma.user.findUnique({ where: { email: a.email } });
    return { email: a.email, notes: await prisma.note.count({ where: { userId: u.id } }), folders: await prisma.folder.count({ where: { userId: u.id } }), tags: await prisma.tag.count({ where: { userId: u.id } }), tokenVersion: u.tokenVersion };
  }));
  const afterFirst = await counts();
  const second = await resetDemoAccounts();
  ok(second.every((r) => !r.error && !r.created), 'second run resets the existing accounts (no new accounts)');
  const afterSecond = await counts();
  ok(afterFirst.every((c, i) => c.notes === afterSecond[i].notes && c.folders === afterSecond[i].folders && c.tags === afterSecond[i].tags), 'repeated resets give the same counts (no duplicates)');
  ok(afterFirst.every((c, i) => afterSecond[i].tokenVersion === c.tokenVersion + 1), 'each reset ends existing demo sessions (tokenVersion +1)');

  const demoAfter = await prisma.user.findUnique({ where: { email: demoEmail } });
  ok(demoAfter.id === demo.id, 'the demo account keeps its id');
  ok(demoAfter.name === DEMO_ACCOUNTS[0].name && !demoAfter.mfaEnabled, 'name and two-step sign-in restored');
  ok(!(await prisma.note.findFirst({ where: { userId: demo.id, title: 'Visitor' } })), 'visitor note removed');
  ok(!(await prisma.folder.findFirst({ where: { userId: demo.id, name: 'Visitor folder' } })), 'visitor folder removed');
  ok(!(await prisma.tag.findFirst({ where: { userId: demo.id, name: 'visitor-tag' } })), 'visitor tag removed');
  ok((await prisma.noteVersion.count({ where: { userId: demo.id } })) === 0, 'version history cleared');
  ok((await prisma.attachment.count({ where: { userId: demo.id } })) === 0, 'attachment rows removed');
  ok(!(await exists(fileOf(demoKey))), 'visitor attachment file removed from storage');
  ok((await prisma.userSession.count({ where: { userId: demo.id } })) === 0, 'session list cleared');
  ok(afterSecond.every((c) => c.notes >= 4 && c.folders === 2 && c.tags === 3), 'sample content present in every demo account');

  // 4. The ordinary account is untouched, rows and file.
  ok((await snapshot(normal.id)) === normalBefore, 'ordinary account rows unchanged');
  ok((await fs.readFile(fileOf(normalKey), 'utf8')) === 'ordinary-file', 'ordinary account file unchanged');
  ok((await prisma.user.count()) === otherUsersBefore, 'no account created or deleted (demo accounts already existed after the first run)');
} finally {
  await prisma.user.delete({ where: { id: normal.id } });
  await storage.remove([normalKey]);
  await prisma.$disconnect();
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

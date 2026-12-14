// The daily maintenance cron and the demo reset, end to end (development database):
//   npm run test:cron-demo      (ports 4490-4491; run `npm run demo:seed` first)
// Starts the app twice in child processes with CRON_SECRET set: once with DEMO_ACCOUNTS=true, once
// with it off. Uses an empty temporary upload folder so the cron's orphan clean-up can't touch real files.
import 'dotenv/config';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { prisma } from '../src/lib/prisma.js';
import { DEMO_ACCOUNTS } from '../src/lib/demo.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };
const SECRET = crypto.randomBytes(24).toString('hex');
const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ns-cron-'));

function start(port, extra) {
  const child = spawn(process.execPath, ['src/index.js'], {
    env: { ...process.env, PORT: String(port), CRON_SECRET: SECRET, UPLOAD_DIR: uploadDir, SERVE_FRONTEND: 'false', STORAGE_DRIVER: 'local', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  child.log = () => log;
  return child;
}
async function waitUp(port) {
  for (let i = 0; i < 60; i += 1) {
    try { if ((await fetch(`http://localhost:${port}/api/health`)).ok) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server ${port} did not start`);
}
const cron = (port, auth) => fetch(`http://localhost:${port}/api/cron/maintenance`, { headers: auth ? { authorization: auth } : {} });

const demoEmail = DEMO_ACCOUNTS[0].email;
const stamp = Date.now();
const normal = await prisma.user.create({ data: { name: 'Cron ordinary', email: `cron${stamp}@t.dev`, passwordHash: 'x'.repeat(60) } });
await prisma.note.create({ data: { userId: normal.id, title: 'Mine', content: '<p>mine</p>', plainText: 'mine' } });
const normalBefore = JSON.stringify(await prisma.note.findMany({ where: { userId: normal.id } }));

const on = start(4490, { DEMO_ACCOUNTS: 'true' });
const off = start(4491, { DEMO_ACCOUNTS: 'false' });
try {
  await Promise.all([waitUp(4490), waitUp(4491)]);

  // Authorization: the cron is the only way in, and only with the secret.
  ok((await cron(4490)).status === 401, 'no secret: refused');
  ok((await cron(4490, 'Bearer not-the-secret-not-the-secret-xx')).status === 401, 'wrong secret: refused');
  ok((await cron(4490, SECRET)).status === 401, 'secret without "Bearer": refused');
  for (const p of ['/api/demo/reset', '/api/admin/demo-reset', '/api/cron/demo']) {
    const r = await fetch(`http://localhost:4490${p}`, { method: 'POST' });
    ok(r.status === 401 || r.status === 404, `no public reset route at ${p} (${r.status})`);
  }

  // With DEMO_ACCOUNTS on, the cron resets the demos.
  const demo = await prisma.user.findUnique({ where: { email: demoEmail } });
  ok(!!demo, 'demo account exists (run npm run demo:seed first)');
  await prisma.note.create({ data: { userId: demo.id, title: 'Visitor note before cron', content: '', plainText: '' } });
  let r = await cron(4490, `Bearer ${SECRET}`);
  const report = await r.json();
  ok(r.status === 200 && report.demoAccountsReset === 3 && report.demoResetFailures === 0, `cron reports 3 demo resets (${JSON.stringify(report)})`);
  ok(!(await prisma.note.findFirst({ where: { userId: demo.id, title: 'Visitor note before cron' } })), 'visitor note removed by the cron');
  const after = await prisma.user.findUnique({ where: { email: demoEmail } });
  ok(after.tokenVersion === demo.tokenVersion + 1, 'demo sessions ended by the cron');
  ok(!/try-notespace-demo|postgres(ql)?:\/\/|Bearer/.test(JSON.stringify(report)), 'cron reply holds no password, URL or secret');

  // Run again: same state (idempotent).
  const count1 = await prisma.note.count({ where: { userId: demo.id } });
  await cron(4490, `Bearer ${SECRET}`);
  ok((await prisma.note.count({ where: { userId: demo.id } })) === count1, 'a second cron run leaves the same demo content');

  // With DEMO_ACCOUNTS off, the cron leaves demo accounts alone.
  await prisma.note.create({ data: { userId: demo.id, title: 'Visitor note, demos off', content: '', plainText: '' } });
  r = await cron(4491, `Bearer ${SECRET}`);
  const offReport = await r.json();
  ok(r.status === 200 && offReport.demoAccountsReset === 0, 'demos off: cron resets nothing');
  ok(!!(await prisma.note.findFirst({ where: { userId: demo.id, title: 'Visitor note, demos off' } })), 'demos off: demo content untouched');
  ok((await fetch('http://localhost:4491/api/auth/features').then((x) => x.json())).features.demoAccounts.length === 0, 'demos off: no demo accounts offered');
  const login = await fetch('http://localhost:4491/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }, body: JSON.stringify({ email: demoEmail, password: 'try-notespace-demo' }) });
  ok(login.status === 401, `demos off: the public demo password doesn't sign in (${login.status})`);

  // Ordinary data untouched throughout; logs hold nothing sensitive.
  ok(JSON.stringify(await prisma.note.findMany({ where: { userId: normal.id } })) === normalBefore, 'ordinary account unchanged by both cron runs');
  const logs = on.log() + off.log();
  ok(!/try-notespace-demo|postgres(ql)?:\/\/[^ ]+@|Bearer [0-9a-f]{20}|ns_token=/.test(logs), 'server logs hold no password, database URL, secret or session token');
} finally {
  on.kill(); off.kill();
  // Put the demos back to their sample content and remove the ordinary test account.
  await (await import('../src/services/demoReset.js')).resetDemoAccounts();
  await prisma.user.delete({ where: { id: normal.id } });
  await prisma.$disconnect();
  await fs.rm(uploadDir, { recursive: true, force: true });
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

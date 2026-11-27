// Removes test accounts (and everything they own) that match explicit email domains or addresses.
// Dry run by default; nothing is deleted without --confirm. Nothing is matched without criteria.
//
//   node scripts/cleanup-test-data.mjs --domain t.dev --domain notespace.test          (preview)
//   node scripts/cleanup-test-data.mjs --domain t.dev --email someone@x.com --confirm  (delete)
//
// Refuses to delete when NODE_ENV=production unless --allow-production is also given.
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { cloudStorageFromEnv } from './pg.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uploadDir = process.env.UPLOAD_DIR ? path.resolve(root, process.env.UPLOAD_DIR) : path.join(root, 'uploads');
const args = process.argv.slice(2);
const values = (flag) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1].toLowerCase()] : []));
const domains = values('--domain').map((d) => d.replace(/^@/, ''));
const emails = values('--email');
const confirm = args.includes('--confirm');

if (!domains.length && !emails.length) {
  console.error('Specify which accounts to remove with --domain <domain> and/or --email <address>.');
  process.exit(1);
}
if (confirm && process.env.NODE_ENV === 'production' && !args.includes('--allow-production')) {
  console.error('NODE_ENV=production: refusing to delete. Add --allow-production if you are sure (take a backup first).');
  process.exit(1);
}

const prisma = new PrismaClient();
try {
  const users = await prisma.user.findMany({
    where: { OR: [...domains.map((d) => ({ email: { endsWith: `@${d}` } })), ...emails.map((e) => ({ email: e }))] },
    select: {
      id: true, email: true, createdAt: true,
      _count: { select: { notes: true, folders: true, tags: true, attachments: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  if (!users.length) {
    console.log('No matching accounts.');
  } else {
    console.table(users.map((u) => ({ email: u.email, created: u.createdAt.toISOString().slice(0, 10), ...u._count })));
    if (!confirm) {
      console.log(`\nDry run: ${users.length} account(s) would be deleted with all their data. Re-run with --confirm to delete.`);
    } else {
      const ids = users.map((u) => u.id);
      const files = await prisma.attachment.findMany({ where: { userId: { in: ids } }, select: { storedName: true } });
      // Rows first (notes, folders, tags, attachments cascade from the user), then the stored files.
      const { count } = await prisma.user.deleteMany({ where: { id: { in: ids } } });
      const cloud = await cloudStorageFromEnv();
      if (cloud) await cloud.remove(files.map((f) => f.storedName));
      else await Promise.all(files.map((f) => fs.unlink(path.join(uploadDir, f.storedName)).catch(() => {})));
      console.log(`Deleted ${count} account(s) and ${files.length} attachment file(s).`);
    }
  }
} finally {
  await prisma.$disconnect();
}

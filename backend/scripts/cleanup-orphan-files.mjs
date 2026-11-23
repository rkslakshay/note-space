// Finds attachment files on disk that no database row refers to (left behind if the server stopped
// between deleting an account or note and removing its files, or if removal failed).
// Dry run by default; nothing is deleted without --confirm. Files younger than an hour are skipped,
// since an upload writes its file just before its row. Only NoteSpace's own file names are considered.
//
//   node scripts/cleanup-orphan-files.mjs             (preview)
//   node scripts/cleanup-orphan-files.mjs --confirm   (delete)
//
// Refuses to delete when NODE_ENV=production unless --allow-production is also given. Run it only
// against the database these files belong to: after a restore from an older backup, check first.
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uploadDir = process.env.UPLOAD_DIR ? path.resolve(root, process.env.UPLOAD_DIR) : path.join(root, 'uploads');
const args = process.argv.slice(2);
const confirm = args.includes('--confirm');
const STORED_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp|pdf)$/;
const MIN_AGE_MS = 60 * 60 * 1000;

if (confirm && process.env.NODE_ENV === 'production' && !args.includes('--allow-production')) {
  console.error('NODE_ENV=production: refusing to delete. Add --allow-production if you are sure (take a backup first).');
  process.exit(1);
}

const prisma = new PrismaClient();
try {
  const names = (await fs.readdir(uploadDir).catch(() => [])).filter((n) => STORED_NAME.test(n));
  const known = new Set((await prisma.attachment.findMany({ select: { storedName: true } })).map((a) => a.storedName));
  const now = Date.now();
  const orphans = [];
  for (const name of names) {
    if (known.has(name)) continue;
    const { mtimeMs, size } = await fs.stat(path.join(uploadDir, name));
    if (now - mtimeMs >= MIN_AGE_MS) orphans.push({ name, size });
  }
  const bytes = orphans.reduce((sum, f) => sum + f.size, 0);
  console.log(`${names.length} attachment file(s) in ${uploadDir}, ${orphans.length} orphaned (${(bytes / 1024).toFixed(1)} KB).`);
  if (orphans.length && !confirm) {
    console.log('Dry run: nothing deleted. Re-run with --confirm to delete them.');
  } else if (orphans.length) {
    await Promise.all(orphans.map((f) => fs.unlink(path.join(uploadDir, f.name))));
    console.log(`Deleted ${orphans.length} file(s).`);
  }
} finally {
  await prisma.$disconnect();
}

// Restores a backup made by backup.mjs into the database in DATABASE_URL.
// Usage: node scripts/restore.mjs <backupDir> --confirm
//
// WARNING: the database restore REPLACES the NoteSpace tables in the target database with the
// backup's contents. Attachment files are only added: existing files are never overwritten.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudStorageFromEnv, localKeys, pgEnvFromUrl, runPgTool } from './pg.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uploadDir = process.env.UPLOAD_DIR ? path.resolve(root, process.env.UPLOAD_DIR) : path.join(root, 'uploads');
const args = process.argv.slice(2);
const source = args.find((a) => !a.startsWith('--'));
const confirmed = args.includes('--confirm');

try {
  if (!source) throw new Error('usage: node scripts/restore.mjs <backupDir> --confirm');
  const dir = path.resolve(source);
  const dump = path.join(dir, 'database.dump');
  await fs.access(dump).catch(() => { throw new Error(`${dump} not found`); });
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8').catch(() => '{}'));
  const { env } = pgEnvFromUrl(process.env.DATABASE_URL);

  console.log(`Backup:   ${dir} (created ${manifest.createdAt ?? 'unknown'})`);
  console.log(`Target:   database "${env.PGDATABASE}" on ${env.PGHOST}:${env.PGPORT}, uploads in ${uploadDir}`);
  if (!confirmed) {
    console.log('\nDry run. This would REPLACE all NoteSpace tables in the target database and add missing attachment files.');
    console.log('Stop the app, then re-run with --confirm to proceed.');
    process.exit(1);
  }

  console.log('Restoring database...');
  await runPgTool('pg_restore', ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--single-transaction', '--dbname', env.PGDATABASE, dump], env);

  console.log('Restoring attachments (existing files are kept)...');
  const files = await localKeys(path.join(dir, 'uploads'));
  const cloud = await cloudStorageFromEnv();
  let copied = 0;
  if (cloud) {
    const present = new Set();
    for await (const { key } of cloud.list()) present.add(key);
    const { contentTypeOf } = await import('../src/storage/keys.js');
    for (const key of files.filter((k) => !present.has(k))) {
      await cloud.put(key, await fs.readFile(path.join(dir, 'uploads', key)), contentTypeOf(key));
      copied++;
    }
  } else {
    for (const key of files) {
      try {
        await fs.mkdir(path.dirname(path.join(uploadDir, key)), { recursive: true });
        await fs.copyFile(path.join(dir, 'uploads', key), path.join(uploadDir, key), fs.constants.COPYFILE_EXCL);
        copied++;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  }
  console.log(`Restore complete: database restored, ${copied} attachment file(s) copied, ${files.length - copied} already present.`);
  console.log('Next: run "npx prisma migrate deploy" (applies any migrations newer than the backup), then start the app.');
} catch (err) {
  console.error(`Restore failed: ${err.message}`);
  process.exit(1);
}

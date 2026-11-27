// Backs up the database (pg_dump custom format) and the attachment files, from the upload folder or,
// with STORAGE_DRIVER=supabase, from the Supabase bucket. BACKUP_SKIP_FILES=1 backs up the database only.
// Usage: node scripts/backup.mjs [targetDir]      (default: BACKUP_DIR or backend/backups)
// For a Supabase database, use its session pooler or direct URL (port 5432) as DATABASE_URL.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { cloudStorageFromEnv, localKeys, pgEnvFromUrl, runPgTool } from './pg.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uploadDir = process.env.UPLOAD_DIR ? path.resolve(root, process.env.UPLOAD_DIR) : path.join(root, 'uploads');
const baseDir = path.resolve(process.argv[2] || process.env.BACKUP_DIR || path.join(root, 'backups'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(baseDir, `notespace-${stamp}`);

try {
  const { env, schema } = pgEnvFromUrl(process.env.DATABASE_URL);
  // Owner-only permissions: backups contain all user data.
  await fs.mkdir(target, { recursive: true, mode: 0o700 });

  console.log(`Dumping database "${env.PGDATABASE}" on ${env.PGHOST}:${env.PGPORT}...`);
  await runPgTool('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--schema=${schema}`, '--file', path.join(target, 'database.dump')], env);

  const uploads = path.join(target, 'uploads');
  await fs.mkdir(uploads);
  let files = 0;
  const cloud = await cloudStorageFromEnv();
  if (process.env.BACKUP_SKIP_FILES === '1') {
    console.log('Skipping attachment files (BACKUP_SKIP_FILES=1).');
  } else if (cloud) {
    console.log('Downloading attachments from Supabase Storage...');
    for await (const { key } of cloud.list()) {
      const stream = await cloud.open(key);
      if (!stream) continue;
      await fs.mkdir(path.dirname(path.join(uploads, key)), { recursive: true });
      await pipeline(stream, createWriteStream(path.join(uploads, key)));
      files++;
    }
  } else {
    console.log(`Copying attachments from ${uploadDir}...`);
    for (const key of await localKeys(uploadDir)) {
      await fs.mkdir(path.dirname(path.join(uploads, key)), { recursive: true });
      await fs.copyFile(path.join(uploadDir, key), path.join(uploads, key));
      files++;
    }
  }

  const { size } = await fs.stat(path.join(target, 'database.dump'));
  await fs.writeFile(path.join(target, 'manifest.json'), `${JSON.stringify({
    createdAt: new Date().toISOString(), database: env.PGDATABASE, schema, databaseDumpBytes: size, attachmentFiles: files,
  }, null, 2)}\n`, { mode: 0o600 });

  console.log(`Backup complete: ${target}\n  database.dump (${(size / 1024).toFixed(1)} KB), ${files} attachment file(s)`);
} catch (err) {
  console.error(`Backup failed: ${err.message}`);
  await fs.rm(target, { recursive: true, force: true });
  process.exit(1);
}

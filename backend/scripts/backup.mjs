// Backs up the database (pg_dump custom format) and the attachment files.
// Usage: node scripts/backup.mjs [targetDir]      (default: BACKUP_DIR or backend/backups)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pgEnvFromUrl, runPgTool } from './pg.mjs';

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

  console.log(`Copying attachments from ${uploadDir}...`);
  let files = 0;
  try {
    await fs.cp(uploadDir, path.join(target, 'uploads'), { recursive: true, filter: (src) => path.basename(src) !== '.gitkeep' });
    files = (await fs.readdir(path.join(target, 'uploads'))).length;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    await fs.mkdir(path.join(target, 'uploads'));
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

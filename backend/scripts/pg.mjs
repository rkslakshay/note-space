// Shared helpers for the backup/restore scripts.
import 'dotenv/config';
import { spawn } from 'node:child_process';
import path from 'node:path';

// Credentials go to pg_dump/pg_restore through environment variables of the child process only,
// so they never appear on the command line, in `ps` output or in logs.
export function pgEnvFromUrl(url) {
  if (!url) throw new Error('DATABASE_URL is not set');
  const u = new URL(url);
  const env = {
    PGHOST: u.hostname,
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
  };
  const sslmode = u.searchParams.get('sslmode');
  if (sslmode) env.PGSSLMODE = sslmode;
  return { env, schema: u.searchParams.get('schema') || 'public' };
}

// The Supabase bucket, when attachments live there (STORAGE_DRIVER=supabase), else null.
export async function cloudStorageFromEnv() {
  if (process.env.STORAGE_DRIVER !== 'supabase') return null;
  const { createSupabaseStorage } = await import('../src/storage/supabaseStorage.js');
  const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!process.env.SUPABASE_URL || !secretKey) throw new Error('STORAGE_DRIVER=supabase needs SUPABASE_URL and SUPABASE_SECRET_KEY');
  return createSupabaseStorage({ url: new URL(process.env.SUPABASE_URL).origin, secretKey, bucket: process.env.SUPABASE_BUCKET || 'attachments' });
}

// Attachment keys ("<userId>/<uuid>.<ext>" or "<uuid>.<ext>") of the files under `dir`.
export async function localKeys(dir) {
  const { isStorageKey } = await import('../src/storage/keys.js');
  const fs = await import('node:fs/promises');
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch((err) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  return entries.filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/'))
    .filter(isStorageKey);
}

// Runs a PostgreSQL client tool (from PATH, or from PG_BIN if set).
export function runPgTool(tool, args, pgEnv) {
  const bin = process.env.PG_BIN ? path.join(process.env.PG_BIN, tool) : tool;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env: { ...process.env, ...pgEnv }, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', (err) => reject(err.code === 'ENOENT'
      ? new Error(`${tool} not found. Install the PostgreSQL client tools or set PG_BIN to their folder.`)
      : err));
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${tool} exited with code ${code}`))));
  });
}

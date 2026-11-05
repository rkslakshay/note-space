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

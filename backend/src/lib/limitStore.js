import crypto from 'node:crypto';
import { config } from '../config.js';
import { prisma } from './prisma.js';

/**
 * Counters behind rate limits and export locks.
 * - "memory": per process. Fine for a single long-running server (and the default in development).
 * - "database": one shared table, so limits hold when requests are spread over many serverless
 *   instances that share nothing else. Each update is a single atomic statement.
 * Keys are hashed, so emails and IPs are not stored as such.
 */
export const limitKey = (name, value) => `${name}:${crypto.createHash('sha256').update(String(value)).digest('base64url')}`;

function memoryStore() {
  const entries = new Map(); // key -> { count, reset }
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of entries) if (entry.reset < now) entries.delete(key);
  }, 60 * 1000).unref();
  const live = (key) => {
    const entry = entries.get(key);
    return entry && entry.reset >= Date.now() ? entry : null;
  };

  return {
    async hit(key, windowMs) {
      let entry = live(key);
      if (!entry) {
        entry = { count: 0, reset: Date.now() + windowMs };
        entries.set(key, entry);
      }
      entry.count += 1;
      return { count: entry.count, resetAt: entry.reset };
    },
    async peek(key) {
      const entry = live(key);
      return entry ? { count: entry.count, resetAt: entry.reset } : null;
    },
    async clear(key) {
      entries.delete(key);
    },
    async acquire(key, ttlMs) {
      if (live(key)) return false;
      entries.set(key, { count: 1, reset: Date.now() + ttlMs });
      return true;
    },
    async countActive(prefix) {
      let n = 0;
      for (const key of entries.keys()) if (key.startsWith(prefix) && live(key)) n += 1;
      return n;
    },
    async purge() {
      return 0;
    },
  };
}

function databaseStore() {
  return {
    // Starts a new window if the old one has expired, otherwise counts one more hit.
    async hit(key, windowMs) {
      const [row] = await prisma.$queryRaw`
        INSERT INTO "RateLimit" ("key", "count", "resetAt")
        VALUES (${key}, 1, (now() AT TIME ZONE 'UTC') + ${windowMs}::int * interval '1 millisecond')
        ON CONFLICT ("key") DO UPDATE SET
          "count" = CASE WHEN "RateLimit"."resetAt" < (now() AT TIME ZONE 'UTC') THEN 1 ELSE "RateLimit"."count" + 1 END,
          "resetAt" = CASE WHEN "RateLimit"."resetAt" < (now() AT TIME ZONE 'UTC') THEN EXCLUDED."resetAt" ELSE "RateLimit"."resetAt" END
        RETURNING "count", "resetAt"`;
      return { count: row.count, resetAt: row.resetAt.getTime() };
    },
    async peek(key) {
      const [row] = await prisma.$queryRaw`
        SELECT "count", "resetAt" FROM "RateLimit" WHERE "key" = ${key} AND "resetAt" >= (now() AT TIME ZONE 'UTC')`;
      return row ? { count: row.count, resetAt: row.resetAt.getTime() } : null;
    },
    async clear(key) {
      await prisma.$executeRaw`DELETE FROM "RateLimit" WHERE "key" = ${key}`;
    },
    // Takes the lock unless someone holds an unexpired one. The TTL frees it if its holder crashes.
    async acquire(key, ttlMs) {
      const rows = await prisma.$queryRaw`
        INSERT INTO "RateLimit" ("key", "count", "resetAt")
        VALUES (${key}, 1, (now() AT TIME ZONE 'UTC') + ${ttlMs}::int * interval '1 millisecond')
        ON CONFLICT ("key") DO UPDATE SET "count" = 1, "resetAt" = EXCLUDED."resetAt"
          WHERE "RateLimit"."resetAt" < (now() AT TIME ZONE 'UTC')
        RETURNING "key"`;
      return rows.length > 0;
    },
    async countActive(prefix) {
      const [{ n }] = await prisma.$queryRaw`
        SELECT count(*)::int AS n FROM "RateLimit" WHERE starts_with("key", ${prefix}) AND "resetAt" >= (now() AT TIME ZONE 'UTC')`;
      return n;
    },
    async purge() {
      return prisma.$executeRaw`DELETE FROM "RateLimit" WHERE "resetAt" < (now() AT TIME ZONE 'UTC')`;
    },
  };
}

export const limitStore = config.rateLimitStore === 'database' ? databaseStore() : memoryStore();

export const secondsUntil = (resetAt) => Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));

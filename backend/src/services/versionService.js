import { Prisma } from '@prisma/client';
import { config } from '../config.js';
import { HttpError, notFound } from '../lib/httpError.js';

/**
 * Locks the note row for the rest of the transaction (SELECT ... FOR UPDATE) and returns its current
 * state. Every writer of title/content goes through this lock, so a snapshot always records exactly
 * the state that is about to be replaced, and two writers can never interleave.
 */
export async function lockNote(tx, userId, noteId) {
  const rows = await tx.$queryRaw(Prisma.sql`
    SELECT "id", "title", "content", "revision", "deletedAt"
    FROM "Note" WHERE "id" = ${noteId} AND "userId" = ${userId}
    FOR UPDATE`);
  if (!rows.length) throw notFound('Note');
  return rows[0];
}

export function assertRevision(note, baseRevision) {
  if (baseRevision !== undefined && note.revision !== baseRevision) {
    throw new HttpError(409, 'This note was changed elsewhere. Reload to get the latest version.');
  }
}

/**
 * Saves `previous` (the note's state before a change) as a version when it is worth keeping:
 * - nothing is stored when the title and content are unchanged, or when the note was blank;
 * - nothing is stored when it is identical to the newest version (no duplicates);
 * - unless `force` is set, at most one snapshot is taken per `versionIntervalMs`, so a continuous
 *   editing session keeps the state from before the session instead of every auto-save.
 * Returns true when a version was created. Must run inside the transaction holding lockNote().
 */
export async function snapshotIfMeaningful(tx, { userId, noteId, previous, next, force = false, retention = config.versionRetention }) {
  if (previous.title === next.title && previous.content === next.content) return false;
  if (!previous.title.trim() && !previous.content.trim()) return false;

  const latest = await tx.noteVersion.findFirst({
    where: { noteId, userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { title: true, content: true, createdAt: true },
  });
  if (latest && latest.title === previous.title && latest.content === previous.content) return false;
  if (!force && latest && Date.now() - latest.createdAt.getTime() < config.versionIntervalMs) return false;

  await tx.noteVersion.create({ data: { noteId, userId, title: previous.title, content: previous.content } });
  await pruneVersions(tx, userId, noteId, retention);
  return true;
}

// Retention: keep the newest `retention` (VERSION_RETENTION; fewer for demo accounts) versions of this note only. Scoped by note and owner,
// so it can never touch another note's or another user's history (or the note itself).
export async function pruneVersions(tx, userId, noteId, retention = config.versionRetention) {
  const stale = await tx.noteVersion.findMany({
    where: { noteId, userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: retention,
    select: { id: true },
  });
  if (stale.length) {
    await tx.noteVersion.deleteMany({ where: { noteId, userId, id: { in: stale.map((v) => v.id) } } });
  }
}

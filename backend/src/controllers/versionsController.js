import { prisma } from '../lib/prisma.js';
import { versionRetentionFor } from '../lib/demo.js';
import { HttpError, notFound } from '../lib/httpError.js';
import { detailInclude, getOwnedNote, htmlToText, toDetail } from '../services/noteService.js';
import { assertRevision, lockNote, snapshotIfMeaningful } from '../services/versionService.js';

const versionWhere = (req) => ({ id: req.params.versionId, noteId: req.params.id, userId: req.userId });

// History is readable for any note the user owns, including notes in Trash.
export async function listVersions(req, res) {
  await getOwnedNote(req.userId, req.params.id);
  const versions = await prisma.noteVersion.findMany({
    where: { noteId: req.params.id, userId: req.userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, title: true, content: true, createdAt: true },
  });
  res.json({
    versions: versions.map(({ content, ...v }) => {
      const text = htmlToText(content);
      return { ...v, excerpt: text.slice(0, 200), words: text ? text.split(/\s+/).length : 0 };
    }),
  });
}

export async function getVersion(req, res) {
  await getOwnedNote(req.userId, req.params.id);
  const version = await prisma.noteVersion.findFirst({
    where: versionWhere(req),
    select: { id: true, noteId: true, title: true, content: true, createdAt: true },
  });
  if (!version) throw notFound('Version');
  res.json({ version });
}

/**
 * Restores a version's title and content. Requires `baseRevision` (the revision the client is
 * looking at): if the note changed since, nothing happens and 409 is returned. The current state is
 * saved as a version first, so a restore can itself be undone.
 */
export async function restoreVersion(req, res) {
  const { baseRevision } = req.body;
  await getOwnedNote(req.userId, req.params.id);

  await prisma.$transaction(async (tx) => {
    const current = await lockNote(tx, req.userId, req.params.id);
    if (current.deletedAt) throw new HttpError(409, 'Restore this note from Trash before restoring a version');
    assertRevision(current, baseRevision);

    const version = await tx.noteVersion.findFirst({ where: versionWhere(req), select: { title: true, content: true } });
    if (!version) throw notFound('Version');
    if (version.title === current.title && version.content === current.content) return; // already current

    await snapshotIfMeaningful(tx, {
      retention: versionRetentionFor(req),
      userId: req.userId,
      noteId: current.id,
      previous: { title: current.title, content: current.content },
      next: version,
      force: true,
    });
    const { count } = await tx.note.updateMany({
      where: { id: current.id, userId: req.userId, deletedAt: null, revision: current.revision },
      data: {
        title: version.title,
        content: version.content,
        plainText: htmlToText(version.content),
        revision: { increment: 1 },
      },
    });
    if (!count) throw new HttpError(409, 'This note was changed elsewhere. Reload to get the latest version.');
  });

  const note = await prisma.note.findUnique({ where: { id: req.params.id }, include: detailInclude });
  res.json({ note: toDetail(note) });
}

import { prisma } from '../lib/prisma.js';
import { HttpError, notFound } from '../lib/httpError.js';
import {
  assertFolderOwned, assertTagsOwned, detailInclude, getOwnedNote, htmlToText,
  listSelect, purgeNotes, toDetail, toListItems,
} from '../services/noteService.js';
import { assertRevision, lockNote, snapshotIfMeaningful } from '../services/versionService.js';

export async function listNotes(req, res) {
  const { view, folderId, tagId, q, sort, limit, offset } = req.validatedQuery;
  const where = { userId: req.userId };

  if (view === 'trash') where.deletedAt = { not: null };
  else {
    where.deletedAt = null;
    where.isArchived = view === 'archived';
    if (view === 'pinned') where.isPinned = true;
  }
  if (folderId === 'none') where.folderId = null;
  else if (folderId) where.folderId = folderId;
  if (tagId) where.tags = { some: { tagId } };
  if (q) {
    // Prisma passes `contains` to ILIKE unescaped, so "%" and "_" would act as wildcards.
    const term = q.replace(/[\\%_]/g, '\\$&');
    where.OR = [
      { title: { contains: term, mode: 'insensitive' } },
      { plainText: { contains: term, mode: 'insensitive' } },
      { tags: { some: { tag: { name: { contains: term, mode: 'insensitive' } } } } },
    ];
  }

  const orderBy = [
    ...(sort === 'title' ? [{ title: 'asc' }]
      : sort === 'created' ? [{ createdAt: 'desc' }]
      : view === 'trash' ? [{ deletedAt: 'desc' }]
      : [{ isPinned: 'desc' }, { updatedAt: 'desc' }]),
    { id: 'asc' }, // stable order so pages never skip or repeat notes
  ];

  // Fetch one extra row to know whether another page exists.
  const rows = await prisma.note.findMany({ where, orderBy, select: listSelect, skip: offset, take: limit + 1 });
  res.json({ notes: await toListItems(rows.slice(0, limit)), hasMore: rows.length > limit });
}

export async function getNote(req, res) {
  const note = await prisma.note.findFirst({ where: { id: req.params.id, userId: req.userId }, include: detailInclude });
  if (!note) throw notFound('Note');
  res.json({ note: toDetail(note) });
}

export async function createNote(req, res) {
  const { title = '', content = '', folderId = null, tagIds = [] } = req.body;
  await assertFolderOwned(req.userId, folderId);
  await assertTagsOwned(req.userId, tagIds);
  const note = await prisma.note.create({
    data: {
      title, content, plainText: htmlToText(content), folderId, userId: req.userId,
      tags: { create: [...new Set(tagIds)].map((tagId) => ({ tagId })) },
    },
    include: detailInclude,
  });
  res.status(201).json({ note: toDetail(note) });
}

export async function updateNote(req, res) {
  const { id } = req.params;
  const { title, content, folderId, isPinned, isArchived, tagIds, baseRevision } = req.body;
  const existing = await getOwnedNote(req.userId, id);
  if (existing.deletedAt) throw new HttpError(409, 'Restore this note from Trash before editing it');
  if (folderId !== undefined) await assertFolderOwned(req.userId, folderId);
  if (tagIds !== undefined) await assertTagsOwned(req.userId, tagIds);

  const data = {};
  if (folderId !== undefined) data.folderId = folderId;
  if (isPinned !== undefined) data.isPinned = isPinned;
  if (isArchived !== undefined) data.isArchived = isArchived;
  const editsText = title !== undefined || content !== undefined;
  if (title !== undefined) data.title = title;
  if (content !== undefined) { data.content = content; data.plainText = htmlToText(content); }
  if (editsText) data.revision = { increment: 1 };

  if (Object.keys(data).length || tagIds !== undefined) await prisma.$transaction(async (tx) => {
    if (editsText) {
      // Lock the row so the snapshot records exactly the state this save replaces.
      const current = await lockNote(tx, req.userId, id);
      if (current.deletedAt) throw new HttpError(409, 'Restore this note from Trash before editing it');
      assertRevision(current, baseRevision);
      await snapshotIfMeaningful(tx, {
        userId: req.userId,
        noteId: id,
        previous: { title: current.title, content: current.content },
        next: { title: title ?? current.title, content: content ?? current.content },
      });
    }
    // Scoping every write to "owned and not in Trash" closes the gap between the check above
    // and the write (e.g. the note being trashed from another tab in between).
    const where = { id, userId: req.userId, deletedAt: null };
    if (editsText && baseRevision !== undefined) where.revision = baseRevision; // optimistic concurrency
    const { count } = await tx.note.updateMany({ where, data: tagIds !== undefined ? { ...data, updatedAt: new Date() } : data });
    if (!count) {
      throw editsText
        ? new HttpError(409, 'This note was changed elsewhere. Reload to get the latest version.')
        : new HttpError(409, 'Restore this note from Trash before editing it');
    }
    if (tagIds !== undefined) {
      await tx.noteTag.deleteMany({ where: { noteId: id } });
      const unique = [...new Set(tagIds)];
      if (unique.length) {
        await tx.noteTag.createMany({ data: unique.map((tagId) => ({ noteId: id, tagId })), skipDuplicates: true });
      }
    }
  });

  const note = await prisma.note.findUnique({ where: { id }, include: detailInclude });
  res.json({ note: toDetail(note) });
}

export async function trashNote(req, res) {
  const note = await getOwnedNote(req.userId, req.params.id);
  if (!note.deletedAt) await prisma.note.update({ where: { id: note.id }, data: { deletedAt: new Date() } });
  res.json({ ok: true });
}

export async function restoreNote(req, res) {
  const note = await getOwnedNote(req.userId, req.params.id);
  await prisma.note.update({ where: { id: note.id }, data: { deletedAt: null } });
  res.json({ ok: true });
}

export async function deleteNotePermanently(req, res) {
  const note = await getOwnedNote(req.userId, req.params.id);
  if (!note.deletedAt) throw new HttpError(409, 'Move the note to Trash before deleting it permanently');
  await purgeNotes(req.userId, { id: note.id });
  res.json({ ok: true });
}

export async function emptyTrash(req, res) {
  const count = await purgeNotes(req.userId, { deletedAt: { not: null } });
  res.json({ ok: true, count });
}

import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../lib/prisma.js';
import { config } from '../config.js';
import { HttpError, notFound } from '../lib/httpError.js';

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

// Derive searchable text from the editor HTML on the server so search never trusts client text.
export function htmlToText(html = '') {
  return html
    .replace(/<(br|\/p|\/h[1-6]|\/li|\/blockquote|\/pre)[^>]*>/gi, '\n')
    // Inline formatting tags sit inside words/sentences: drop them without adding spaces
    // (otherwise "<strong>quality</strong>," becomes "quality ,").
    .replace(/<\/?(strong|b|em|i|u|s|code|a|span|mark|sub|sup)(\s[^>]*)?>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m])
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

export const listSelect = {
  id: true, title: true, isPinned: true, isArchived: true, deletedAt: true,
  folderId: true, createdAt: true, updatedAt: true,
  folder: { select: { id: true, name: true, color: true } },
  tags: { select: { tag: { select: { id: true, name: true } } } },
  _count: { select: { attachments: true } },
};

export const detailInclude = {
  folder: { select: { id: true, name: true, color: true } },
  tags: { select: { tag: { select: { id: true, name: true } } } },
  attachments: { orderBy: { createdAt: 'asc' }, select: { id: true, originalName: true, mimeType: true, size: true, createdAt: true } },
};

const EXCERPT_LENGTH = 240;

function toListItem(note, excerpt) {
  const { tags, _count, ...rest } = note;
  return {
    ...rest,
    excerpt,
    tags: tags.map((t) => t.tag),
    attachmentCount: _count?.attachments ?? 0,
  };
}

// Lists fetch only the start of each note's text: loading whole notes just to cut them to 240
// characters makes every list slow once notes get large. `notes` are already scoped to the user.
export async function toListItems(notes) {
  if (!notes.length) return [];
  const rows = await prisma.$queryRaw`
    SELECT "id", left("plainText", ${EXCERPT_LENGTH}::int) AS "excerpt" FROM "Note"
    WHERE "id" = ANY(${notes.map((n) => n.id)}::text[])`;
  const excerpts = new Map(rows.map((r) => [r.id, r.excerpt]));
  return notes.map((n) => toListItem(n, excerpts.get(n.id) ?? ''));
}

export function toDetail(note) {
  const { plainText, tags, ...rest } = note;
  return { ...rest, tags: tags.map((t) => t.tag) };
}

export async function getOwnedNote(userId, id) {
  const note = await prisma.note.findFirst({ where: { id, userId } });
  if (!note) throw notFound('Note');
  return note;
}

export async function assertFolderOwned(userId, folderId) {
  if (!folderId) return;
  const folder = await prisma.folder.findFirst({ where: { id: folderId, userId }, select: { id: true } });
  if (!folder) throw new HttpError(400, 'Folder not found');
}

export async function assertTagsOwned(userId, tagIds) {
  if (!tagIds?.length) return;
  const count = await prisma.tag.count({ where: { userId, id: { in: tagIds } } });
  if (count !== new Set(tagIds).size) throw new HttpError(400, 'One or more tags not found');
}

// Best-effort: the database is the source of truth, so a file that can't be removed is logged and
// left for scripts/cleanup-orphan-files.mjs. Returns the names that could not be removed.
export async function removeFiles(storedNames) {
  const failed = [];
  await Promise.all(storedNames.map(async (name) => {
    try {
      await fs.unlink(path.join(config.uploadDir, path.basename(name)));
    } catch (err) {
      if (err.code !== 'ENOENT') failed.push(name);
    }
  }));
  if (failed.length) console.error(`Could not remove ${failed.length} attachment file(s): ${failed.join(', ')}`);
  return failed;
}

// Permanently delete notes and their files from disk.
export async function purgeNotes(userId, where) {
  const notes = await prisma.note.findMany({
    where: { ...where, userId },
    select: { id: true, attachments: { select: { storedName: true } } },
  });
  if (!notes.length) return 0;
  await prisma.note.deleteMany({ where: { userId, id: { in: notes.map((n) => n.id) } } });
  await removeFiles(notes.flatMap((n) => n.attachments.map((a) => a.storedName)));
  return notes.length;
}

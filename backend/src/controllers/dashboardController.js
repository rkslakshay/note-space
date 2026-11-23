import { prisma } from '../lib/prisma.js';
import { listSelect, toListItems } from '../services/noteService.js';

export async function getDashboard(req, res) {
  const userId = req.userId;
  const active = { userId, deletedAt: null, isArchived: false };
  const [notes, folders, tags, pinnedCount, archived, trash, recent, pinned] = await Promise.all([
    prisma.note.count({ where: active }),
    prisma.folder.count({ where: { userId } }),
    prisma.tag.count({ where: { userId } }),
    prisma.note.count({ where: { ...active, isPinned: true } }),
    prisma.note.count({ where: { userId, deletedAt: null, isArchived: true } }),
    prisma.note.count({ where: { userId, deletedAt: { not: null } } }),
    prisma.note.findMany({ where: active, orderBy: { updatedAt: 'desc' }, take: 6, select: listSelect }),
    prisma.note.findMany({ where: { ...active, isPinned: true }, orderBy: { updatedAt: 'desc' }, take: 6, select: listSelect }),
  ]);
  res.json({
    stats: { notes, folders, tags, pinned: pinnedCount, archived, trash },
    recent: await toListItems(recent),
    pinned: await toListItems(pinned),
  });
}

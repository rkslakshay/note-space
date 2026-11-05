import { prisma } from '../lib/prisma.js';
import { notFound } from '../lib/httpError.js';

const withCount = { _count: { select: { notes: { where: { deletedAt: null, isArchived: false } } } } };
const shape = ({ _count, ...f }) => ({ ...f, noteCount: _count.notes });

async function ownedFolder(userId, id) {
  const folder = await prisma.folder.findFirst({ where: { id, userId } });
  if (!folder) throw notFound('Folder');
  return folder;
}

export async function listFolders(req, res) {
  const folders = await prisma.folder.findMany({ where: { userId: req.userId }, orderBy: { name: 'asc' }, include: withCount });
  res.json({ folders: folders.map(shape) });
}

export async function createFolder(req, res) {
  const folder = await prisma.folder.create({ data: { ...req.body, userId: req.userId }, include: withCount });
  res.status(201).json({ folder: shape(folder) });
}

export async function updateFolder(req, res) {
  await ownedFolder(req.userId, req.params.id);
  const folder = await prisma.folder.update({ where: { id: req.params.id }, data: req.body, include: withCount });
  res.json({ folder: shape(folder) });
}

// Notes inside a deleted folder are kept and become unfiled (onDelete: SetNull).
export async function deleteFolder(req, res) {
  await ownedFolder(req.userId, req.params.id);
  await prisma.folder.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
}

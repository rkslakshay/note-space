import { prisma } from '../lib/prisma.js';
import { notFound } from '../lib/httpError.js';

const withCount = { _count: { select: { notes: { where: { note: { deletedAt: null } } } } } };
const shape = ({ _count, ...t }) => ({ ...t, noteCount: _count.notes });

async function ownedTag(userId, id) {
  const tag = await prisma.tag.findFirst({ where: { id, userId } });
  if (!tag) throw notFound('Tag');
  return tag;
}

export async function listTags(req, res) {
  const tags = await prisma.tag.findMany({ where: { userId: req.userId }, orderBy: { name: 'asc' }, include: withCount });
  res.json({ tags: tags.map(shape) });
}

export async function createTag(req, res) {
  const tag = await prisma.tag.create({ data: { name: req.body.name, userId: req.userId }, include: withCount });
  res.status(201).json({ tag: shape(tag) });
}

export async function updateTag(req, res) {
  await ownedTag(req.userId, req.params.id);
  const tag = await prisma.tag.update({ where: { id: req.params.id }, data: { name: req.body.name }, include: withCount });
  res.json({ tag: shape(tag) });
}

export async function deleteTag(req, res) {
  await ownedTag(req.userId, req.params.id);
  await prisma.tag.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
}

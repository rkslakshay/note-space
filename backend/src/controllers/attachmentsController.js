import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../lib/prisma.js';
import { config } from '../config.js';
import { HttpError, notFound } from '../lib/httpError.js';
import { ALLOWED_TYPES, matchesSignature } from '../middleware/upload.js';
import { getOwnedNote, removeFiles } from '../services/noteService.js';

// Keep only the base name, without control characters, so it is safe in headers and the UI.
const safeName = (name) => path.basename(name).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255) || 'file';

const publicFields = { id: true, originalName: true, mimeType: true, size: true, createdAt: true };

export async function uploadAttachment(req, res) {
  const note = await getOwnedNote(req.userId, req.params.id);
  if (note.deletedAt) throw new HttpError(409, 'Cannot attach files to a note in Trash');
  const file = req.file;
  if (!file) throw new HttpError(400, 'No file uploaded');
  if (!matchesSignature(file.buffer, file.mimetype)) throw new HttpError(400, 'File content does not match its type');

  // Per-user storage quota so one account can't fill the disk.
  const { _sum } = await prisma.attachment.aggregate({ where: { userId: req.userId }, _sum: { size: true } });
  if ((_sum.size ?? 0) + file.size > config.uploadQuotaBytes) {
    throw new HttpError(413, `Storage limit reached (${Math.round(config.uploadQuotaBytes / 1024 / 1024)} MB). Delete some attachments first.`);
  }

  const storedName = `${crypto.randomUUID()}.${ALLOWED_TYPES[file.mimetype]}`;
  await fs.mkdir(config.uploadDir, { recursive: true });
  await fs.writeFile(path.join(config.uploadDir, storedName), file.buffer);
  try {
    const attachment = await prisma.attachment.create({
      data: {
        noteId: note.id, userId: req.userId, storedName,
        originalName: safeName(file.originalname),
        mimeType: file.mimetype, size: file.size,
      },
      select: publicFields,
    });
    res.status(201).json({ attachment });
  } catch (err) {
    await removeFiles([storedName]);
    throw err;
  }
}

async function ownedAttachment(userId, id) {
  const attachment = await prisma.attachment.findFirst({ where: { id, userId } });
  if (!attachment) throw notFound('Attachment');
  return attachment;
}

export async function serveAttachment(req, res) {
  const a = await ownedAttachment(req.userId, req.params.id);
  const disposition = req.query.download ? 'attachment' : 'inline';
  res.setHeader('Content-Type', a.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Revalidate on every use (ETag makes it cheap) so access is always re-checked for the current session.
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(a.originalName)}`);
  res.sendFile(path.join(config.uploadDir, a.storedName), (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'File missing' });
  });
}

export async function deleteAttachment(req, res) {
  const a = await ownedAttachment(req.userId, req.params.id);
  await prisma.attachment.delete({ where: { id: a.id } });
  await removeFiles([a.storedName]);
  res.json({ ok: true });
}

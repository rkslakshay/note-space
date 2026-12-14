import path from 'node:path';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { config } from '../config.js';
import { DEMO_UPLOAD_QUOTA_BYTES, isDemoEmail } from '../lib/demo.js';
import { HttpError, notFound } from '../lib/httpError.js';
import { signUploadToken, verifyUploadToken } from '../lib/uploadTokens.js';
import { ALLOWED_TYPES, matchesSignature } from '../middleware/upload.js';
import { getOwnedNote, removeFiles } from '../services/noteService.js';
import { newStorageKey, storage } from '../storage/index.js';

// Keep only the base name, without control characters, so it is safe in headers and the UI.
const safeName = (name) => path.basename(name).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255) || 'file';

const publicFields = { id: true, originalName: true, mimeType: true, size: true, createdAt: true };
const UPLOAD_TOKEN_TTL = '30m';

async function writableNote(userId, noteId) {
  const note = await getOwnedNote(userId, noteId);
  if (note.deletedAt) throw new HttpError(409, 'Cannot attach files to a note in Trash');
  return note;
}

// Per-user quota so one account can't fill the storage, and an optional cap on the whole store so a
// free storage tier is never exceeded (STORAGE_TOTAL_LIMIT_MB).
async function assertRoomFor(userId, size) {
  const [mine, all] = await Promise.all([
    prisma.attachment.aggregate({ where: { userId }, _sum: { size: true } }),
    config.storageLimitBytes ? prisma.attachment.aggregate({ _sum: { size: true } }) : null,
  ]);
  // Shared demo accounts get a small allowance, since anyone can upload to them.
  const owner = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  const quota = isDemoEmail(owner?.email) ? DEMO_UPLOAD_QUOTA_BYTES : config.uploadQuotaBytes;
  if ((mine._sum.size ?? 0) + size > quota) {
    throw new HttpError(413, `Storage limit reached (${Math.round(quota / 1024 / 1024)} MB). Delete some attachments first.`);
  }
  if (all && (all._sum.size ?? 0) + size > config.storageLimitBytes) {
    throw new HttpError(507, 'This NoteSpace server has no file storage left. Please contact its administrator.');
  }
}

// Records an object that is already stored. If that fails, the object is removed again so it can't be
// orphaned (a completed upload recorded twice simply returns the existing attachment).
async function record(data) {
  try {
    return await prisma.attachment.create({ data, select: publicFields });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const existing = await prisma.attachment.findFirst({ where: { storedName: data.storedName, userId: data.userId }, select: publicFields });
      if (existing) return existing;
    }
    await removeFiles([data.storedName]);
    throw err;
  }
}

// Multipart upload through the API. Fine for small files and API clients; on Vercel the request body
// limit is 4.5 MB, so the app itself uploads with createUpload/completeUpload instead.
export async function uploadAttachment(req, res) {
  const note = await writableNote(req.userId, req.params.id);
  const file = req.file;
  if (!file) throw new HttpError(400, 'No file uploaded');
  if (!matchesSignature(file.buffer, file.mimetype)) throw new HttpError(400, 'File content does not match its type');
  await assertRoomFor(req.userId, file.size);

  const storedName = newStorageKey(req.userId, ALLOWED_TYPES[file.mimetype]);
  await storage.put(storedName, file.buffer, file.mimetype);
  const attachment = await record({
    noteId: note.id, userId: req.userId, storedName,
    originalName: safeName(file.originalname), mimeType: file.mimetype, size: file.size,
  });
  res.status(201).json({ attachment });
}

/**
 * Step 1 of a direct upload: checks the note, type, size and quota, then returns a one-time upload URL
 * for a new server-chosen key (the file goes straight to storage, not through the API) and a token
 * that step 2 needs. Nothing is recorded yet.
 */
export async function createUpload(req, res) {
  const { name, type, size } = req.body;
  const note = await writableNote(req.userId, req.params.id);
  await assertRoomFor(req.userId, size);
  const key = newStorageKey(req.userId, ALLOWED_TYPES[type]);
  const upload = await storage.createUpload(key, type);
  const token = signUploadToken({ sub: req.userId, noteId: note.id, key, type, name: safeName(name) }, 'ns-attachment', UPLOAD_TOKEN_TTL);
  res.status(201).json({ upload, token });
}

/**
 * Step 2: after the browser has uploaded, checks what actually arrived (size, and the file signature
 * matching the declared type) and records the attachment. Anything wrong removes the object. The token
 * ties the upload to this user, note and key, so it can't be used to claim someone else's file.
 */
export async function completeUpload(req, res) {
  const intent = verifyUploadToken(req.body.token, 'ns-attachment');
  if (!intent || intent.sub !== req.userId || intent.noteId !== req.params.id) {
    throw new HttpError(400, 'This upload is invalid or has expired. Please upload the file again.');
  }
  const discard = async (status, message) => {
    await removeFiles([intent.key]);
    throw new HttpError(status, message);
  };

  const existing = await prisma.attachment.findFirst({ where: { storedName: intent.key, userId: req.userId }, select: publicFields });
  if (existing) return res.json({ attachment: existing });

  const note = await getOwnedNote(req.userId, intent.noteId).catch(() => null);
  if (!note) return discard(404, 'Note not found');
  if (note.deletedAt) return discard(409, 'Cannot attach files to a note in Trash');

  const object = await storage.inspect(intent.key);
  if (!object) throw new HttpError(400, 'The file did not finish uploading. Please try again.');
  if (object.size > config.maxUploadBytes) return discard(413, 'File is too large (max 10 MB)');
  if (!object.size || !matchesSignature(object.head, intent.type)) return discard(400, 'File content does not match its type');
  try {
    await assertRoomFor(req.userId, object.size);
  } catch (err) {
    await removeFiles([intent.key]);
    throw err;
  }

  const attachment = await record({
    noteId: note.id, userId: req.userId, storedName: intent.key, originalName: intent.name, mimeType: intent.type, size: object.size,
  });
  res.status(201).json({ attachment });
}

async function ownedAttachment(userId, id) {
  const attachment = await prisma.attachment.findFirst({ where: { id, userId } });
  if (!attachment) throw notFound('Attachment');
  return attachment;
}

// Ownership is checked on every request; the file itself comes from storage (directly from disk, or
// a redirect to a short-lived signed URL).
export async function serveAttachment(req, res) {
  const a = await ownedAttachment(req.userId, req.params.id);
  await storage.sendFile(res, a.storedName, { name: a.originalName, type: a.mimeType, download: !!req.query.download });
}

export async function deleteAttachment(req, res) {
  const a = await ownedAttachment(req.userId, req.params.id);
  await prisma.attachment.delete({ where: { id: a.id } });
  await removeFiles([a.storedName]);
  res.json({ ok: true });
}

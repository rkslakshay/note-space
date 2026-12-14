import path from 'node:path';
import { Prisma } from '@prisma/client';
import { config } from '../config.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/httpError.js';
import { ZipWriter } from '../lib/zip.js';
import { limitStore } from '../lib/limitStore.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { storage } from '../storage/index.js';

const ROOT = 'notespace-export';
const NOTE_PAGE = 50; // notes can be 2 MB each, so a page holds at most about 100 MB of text
const ATTACHMENT_PAGE = 200;
const MAX_ATTACHMENTS = 60_000; // ZIP entry limit, with room for the JSON files
const ZIP_SAFE_BYTES = 3 * 1024 ** 3; // well inside the 4 GiB ZIP limit
const MAX_CONCURRENT = 3;
// Export locks expire on their own, so a crashed export can't block its user. On Vercel a function
// runs for at most 5 minutes; a long-running server may take longer for very large accounts.
const LEASE_MS = (config.isServerless ? 6 : 60) * 60 * 1000;
const LEASE = 'lease:export:';
const TOO_MANY = 'Too many exports in the last hour. Please try again later.';

export const exportLimit = rateLimit({
  name: 'export', windowMs: 60 * 60 * 1000, max: config.exportRateLimit, key: (req) => req.userId, message: TOO_MANY,
});

const IN_PROGRESS = 'An export is already in progress. Wait for it to finish, then try again.';
const BUSY = 'The server is busy with other exports. Please try again in a few minutes.';

// Locks live in the shared limit store, so they also hold across serverless instances.
async function assertCanStart(userId) {
  if (await limitStore.peek(LEASE + userId)) throw new HttpError(409, IN_PROGRESS);
  if (await limitStore.countActive(LEASE) >= MAX_CONCURRENT) throw new HttpError(503, BUSY);
}

async function startExport(userId) {
  if (await limitStore.countActive(LEASE) >= MAX_CONCURRENT) throw new HttpError(503, BUSY);
  if (!(await limitStore.acquire(LEASE + userId, LEASE_MS))) throw new HttpError(409, IN_PROGRESS);
}

// What an export would contain, and a refusal if it can't be produced. Runs before the download starts.
async function summarize(userId) {
  const [counts] = await prisma.$queryRaw(Prisma.sql`
    SELECT
      (SELECT count(*) FROM "Note" WHERE "userId" = ${userId})::int AS "notes",
      (SELECT count(*) FROM "NoteVersion" WHERE "userId" = ${userId})::int AS "versions",
      (SELECT count(*) FROM "Folder" WHERE "userId" = ${userId})::int AS "folders",
      (SELECT count(*) FROM "Tag" WHERE "userId" = ${userId})::int AS "tags",
      (SELECT count(*) FROM "Attachment" WHERE "userId" = ${userId})::int AS "attachments",
      (SELECT coalesce(sum("size"), 0) FROM "Attachment" WHERE "userId" = ${userId})::float8 AS "attachmentBytes",
      (SELECT coalesce(sum(octet_length("content")), 0) FROM "Note" WHERE "userId" = ${userId})::float8 AS "noteBytes",
      (SELECT coalesce(sum(octet_length("content")), 0) FROM "NoteVersion" WHERE "userId" = ${userId})::float8 AS "versionBytes"`);
  const { noteBytes, versionBytes, ...summary } = counts;
  const estimatedBytes = noteBytes + versionBytes + summary.attachmentBytes;
  if (estimatedBytes > Math.min(ZIP_SAFE_BYTES, config.exportMaxBytes) || summary.attachments > MAX_ATTACHMENTS) {
    const mb = (n) => `${Math.ceil(n / 1024 / 1024)} MB`;
    throw new HttpError(413, `Your data (about ${mb(estimatedBytes)}) is larger than this server can export in one archive (${mb(Math.min(ZIP_SAFE_BYTES, config.exportMaxBytes))}). Delete large attachments you no longer need, or contact the administrator.`);
  }
  return { ...summary, estimatedBytes };
}

export async function exportSummary(req, res) {
  if (await exportLimit.isExhausted(req)) throw new HttpError(429, TOO_MANY);
  await assertCanStart(req.userId);
  res.json({ summary: await summarize(req.userId) });
}

// A name that is safe to extract on any OS: no paths, control or bidi characters, or characters Windows
// forbids. Exported paths start with the attachment's id, so reserved names (CON, NUL) are harmless too.
export function safeFileName(name) {
  const cleaned = String(name)
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const ext = path.extname(cleaned).slice(0, 12);
  const base = ext ? cleaned.slice(0, -path.extname(cleaned).length) : cleaned;
  return `${[...base].slice(0, 80).join('') || 'file'}${ext}`;
}

// Yields a JSON array one element at a time, fetching rows page by page in id order.
async function* jsonRows(fetchPage, shape, onCount) {
  yield Buffer.from('[');
  let cursor;
  let count = 0;
  for (;;) {
    const rows = await fetchPage(cursor);
    if (!rows.length) break;
    for (const row of rows) {
      yield Buffer.from(`${count ? ',' : ''}\n${JSON.stringify(shape(row))}`);
      count += 1;
    }
    cursor = rows[rows.length - 1].id;
  }
  yield Buffer.from('\n]\n');
  onCount(count);
}

const paged = (take, cursor) => ({ take, orderBy: { id: 'asc' }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
const json = (value) => [Buffer.from(`${JSON.stringify(value, null, 2)}\n`)];

// Copies the attachment files into the archive. A file that is missing or unreadable on disk is
// reported in the manifest instead of failing everything else.
async function addAttachments(zip, userId) {
  const written = new Map(); // attachment id -> path inside the archive
  const missing = [];
  let cursor;
  for (;;) {
    const rows = await prisma.attachment.findMany({
      where: { userId }, ...paged(ATTACHMENT_PAGE, cursor),
      select: { id: true, noteId: true, storedName: true, originalName: true },
    });
    if (!rows.length) return { written, missing };
    for (const a of rows) {
      const file = await storage.open(a.storedName);
      if (!file) {
        missing.push({ id: a.id, noteId: a.noteId, originalName: a.originalName });
        continue;
      }
      const relative = `attachments/${a.id}-${safeFileName(a.originalName)}`;
      await zip.add(`${ROOT}/${relative}`, file, { level: 1 });
      written.set(a.id, relative);
    }
    cursor = rows[rows.length - 1].id;
  }
}

async function writeArchive(zip, userId) {
  const [account, folders, tags] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, name: true, email: true, createdAt: true, theme: true, notesView: true },
    }),
    prisma.folder.findMany({ where: { userId }, orderBy: { name: 'asc' }, select: { id: true, name: true, color: true, createdAt: true, updatedAt: true } }),
    prisma.tag.findMany({ where: { userId }, orderBy: { name: 'asc' }, select: { id: true, name: true, createdAt: true } }),
  ]);

  await zip.add(`${ROOT}/folders.json`, json(folders));
  await zip.add(`${ROOT}/tags.json`, json(tags));
  // Files first: notes.json then records exactly which of them made it into the archive.
  const { written, missing } = await addAttachments(zip, userId);

  const counts = { folders: folders.length, tags: tags.length, attachments: written.size };
  await zip.add(`${ROOT}/notes.json`, jsonRows(
    (cursor) => prisma.note.findMany({
      where: { userId }, ...paged(NOTE_PAGE, cursor),
      select: {
        id: true, title: true, content: true, revision: true, dailyDate: true, isPinned: true, isArchived: true, deletedAt: true, folderId: true, createdAt: true, updatedAt: true,
        tags: { select: { tagId: true } },
        attachments: { select: { id: true, originalName: true, mimeType: true, size: true, createdAt: true } },
      },
    }),
    ({ tags: noteTags, attachments, ...note }) => ({
      ...note,
      tagIds: noteTags.map((t) => t.tagId),
      attachments: attachments.map((a) => ({ ...a, path: written.get(a.id) ?? null })),
    }),
    (n) => { counts.notes = n; },
  ));
  await zip.add(`${ROOT}/versions.json`, jsonRows(
    (cursor) => prisma.noteVersion.findMany({
      where: { userId }, ...paged(NOTE_PAGE, cursor),
      select: { id: true, noteId: true, title: true, content: true, createdAt: true },
    }),
    (version) => version,
    (n) => { counts.versions = n; },
  ));

  const { theme, notesView, ...profile } = account;
  await zip.add(`${ROOT}/manifest.json`, json({
    format: 'notespace-export',
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    account: { ...profile, preferences: { theme, notesView } },
    counts,
    missingAttachments: missing,
    notes: [
      'notes.json includes archived notes (isArchived) and notes in Trash (deletedAt).',
      'Note content is the editor\'s HTML. Embedded images point to /api/attachments/<id>/file; <id> matches the attachment ids in notes.json.',
      'An attachment whose path is null could not be included (see missingAttachments).',
      'Data is read progressively, so edits made while the export runs may or may not be included.',
    ],
  }));
  await zip.finish();
}

/**
 * Streams the signed-in user's data as a ZIP. Every query is scoped to req.userId and selects fields
 * explicitly, so hashes, tokens and internal file names can't end up in the archive by accident.
 * A failure after the download has started cuts the connection: the file is then visibly incomplete
 * instead of looking like a good export.
 */
export async function downloadExport(req, res, next) {
  // It's a GET, so SameSite=Lax cookies accompany cross-site links; only the app itself may start one.
  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') throw new HttpError(403, 'Cross-origin request blocked');

  const { userId } = req;
  await startExport(userId);
  try {
    await summarize(userId);
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="notespace-export-${day}.zip"`);
    res.setHeader('Cache-Control', 'no-store');
    await writeArchive(new ZipWriter(res), userId);
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      res.removeHeader('Content-Disposition');
      res.removeHeader('Cache-Control');
      next(err);
    } else {
      if (err.message !== 'Connection closed') console.error('Export failed:', err.message);
      res.destroy(err);
    }
  } finally {
    await limitStore.clear(LEASE + userId).catch(() => {});
  }
}

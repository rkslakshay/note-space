import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { upload } from '../middleware/upload.js';
import * as auth from '../controllers/authController.js';
import * as notes from '../controllers/notesController.js';
import * as folders from '../controllers/foldersController.js';
import * as tags from '../controllers/tagsController.js';
import * as attachments from '../controllers/attachmentsController.js';
import { getDashboard } from '../controllers/dashboardController.js';
import * as versions from '../controllers/versionsController.js';
import * as account from '../controllers/accountController.js';
import * as dataExport from '../controllers/exportController.js';

const id = z.string().uuid('Invalid id');
const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(255);
const FOLDER_COLORS = ['amber', 'rose', 'sky', 'emerald', 'violet', 'slate', 'orange', 'teal'];

const name = z.string().trim().min(1, 'Name is required').max(80, 'Name must be at most 80 characters')
  .refine((n) => !/\p{Cc}/u.test(n), 'Name contains invalid characters');
// bcrypt only uses the first 72 bytes, so longer passwords would be silently truncated.
const newPassword = z.string().min(8, 'Password must be at least 8 characters')
  .refine((p) => Buffer.byteLength(p, 'utf8') <= 72, 'Password must be at most 72 bytes');
const existingPassword = z.string().min(1, 'Password is required').max(128);

const schemas = {
  register: z.object({ name, email, password: newPassword }),
  profile: z.object({ name }),
  preferences: z.object({
    theme: z.enum(['light', 'dark', 'system']).optional(),
    notesView: z.enum(['grid', 'list']).optional(),
  }).refine((p) => p.theme || p.notesView, 'No preferences given'),
  changePassword: z.object({ currentPassword: existingPassword, newPassword }),
  deleteAccount: z.object({
    password: existingPassword,
    confirmation: z.literal('DELETE', { error: 'Type DELETE to confirm' }),
  }),
  login: z.object({ email, password: existingPassword }),
  params: z.object({ id }),
  versionParams: z.object({ id, versionId: id }),
  versionRestore: z.object({ baseRevision: z.number({ error: 'baseRevision is required' }).int().min(0) }),
  noteQuery: z.object({
    view: z.enum(['all', 'pinned', 'archived', 'trash']).default('all'),
    folderId: z.union([id, z.literal('none')]).optional(),
    tagId: id.optional(),
    q: z.string().trim().max(200).optional(),
    sort: z.enum(['updated', 'created', 'title']).default('updated'),
    limit: z.coerce.number().int().min(1).max(200).default(100),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  }),
  noteCreate: z.object({
    title: z.string().max(200).optional(),
    content: z.string().max(2_000_000).optional(),
    folderId: id.nullable().optional(),
    tagIds: z.array(id).max(50).optional(),
  }),
  noteUpdate: z.object({
    title: z.string().max(200).optional(),
    content: z.string().max(2_000_000).optional(),
    folderId: id.nullable().optional(),
    tagIds: z.array(id).max(50).optional(),
    isPinned: z.boolean().optional(),
    isArchived: z.boolean().optional(),
    baseRevision: z.number().int().min(0).optional(),
  }),
  folder: z.object({
    name: z.string().trim().min(1, 'Folder name is required').max(60),
    color: z.enum(FOLDER_COLORS).optional(),
  }),
  folderUpdate: z.object({
    name: z.string().trim().min(1, 'Folder name is required').max(60).optional(),
    color: z.enum(FOLDER_COLORS).optional(),
  }),
  tag: z.object({ name: z.string().trim().min(1, 'Tag name is required').max(40) }),
};

const byId = validate(schemas.params, 'params');
const router = Router();

router.post('/auth/register', rateLimit(), validate(schemas.register), auth.register);
router.post('/auth/login', rateLimit(), validate(schemas.login), auth.login);
router.post('/auth/logout', auth.logout);

// Everything below requires a verified session.
router.use(requireAuth);
router.get('/auth/me', auth.me);
router.get('/dashboard', getDashboard);

// Password checks are limited per account, so a stolen session can't be used to guess the password.
const passwordAttempts = rateLimit({ key: (req) => req.userId });
router.patch('/account/profile', validate(schemas.profile), account.updateProfile);
router.patch('/account/preferences', validate(schemas.preferences), account.updatePreferences);
router.post('/account/password', passwordAttempts, validate(schemas.changePassword), account.changePassword);
router.delete('/account', passwordAttempts, validate(schemas.deleteAccount), account.deleteAccount);
router.get('/account/export/summary', dataExport.exportSummary);
router.get('/account/export', dataExport.exportLimit, dataExport.downloadExport);

router.get('/notes', validate(schemas.noteQuery, 'query'), notes.listNotes);
router.post('/notes', validate(schemas.noteCreate), notes.createNote);
router.delete('/notes/trash', notes.emptyTrash);
router.get('/notes/:id', byId, notes.getNote);
router.patch('/notes/:id', byId, validate(schemas.noteUpdate), notes.updateNote);
router.delete('/notes/:id', byId, notes.trashNote);
router.post('/notes/:id/restore', byId, notes.restoreNote);
router.delete('/notes/:id/permanent', byId, notes.deleteNotePermanently);
router.post('/notes/:id/attachments', byId, upload.single('file'), attachments.uploadAttachment);

const byVersion = validate(schemas.versionParams, 'params');
router.get('/notes/:id/versions', byId, versions.listVersions);
router.get('/notes/:id/versions/:versionId', byVersion, versions.getVersion);
router.post('/notes/:id/versions/:versionId/restore', byVersion, validate(schemas.versionRestore), versions.restoreVersion);

router.get('/attachments/:id/file', byId, attachments.serveAttachment);
router.delete('/attachments/:id', byId, attachments.deleteAttachment);

router.get('/folders', folders.listFolders);
router.post('/folders', validate(schemas.folder), folders.createFolder);
router.patch('/folders/:id', byId, validate(schemas.folderUpdate), folders.updateFolder);
router.delete('/folders/:id', byId, folders.deleteFolder);

router.get('/tags', tags.listTags);
router.post('/tags', validate(schemas.tag), tags.createTag);
router.patch('/tags/:id', byId, validate(schemas.tag), tags.updateTag);
router.delete('/tags/:id', byId, tags.deleteTag);

export default router;

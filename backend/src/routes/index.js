import crypto from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { DEMO_LIMITS, blockDemo, demoCountLimit, demoNoteRules } from '../lib/demo.js';
import { prisma } from '../lib/prisma.js';
import { validate } from '../middleware/validate.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { ALLOWED_TYPES, upload } from '../middleware/upload.js';
import { config } from '../config.js';
import { HttpError } from '../lib/httpError.js';
import { storage } from '../storage/index.js';
import { runMaintenance } from '../services/maintenance.js';
import { TOKEN_PATTERN } from '../services/passwordReset.js';
import * as auth from '../controllers/authController.js';
import * as notes from '../controllers/notesController.js';
import * as folders from '../controllers/foldersController.js';
import * as tags from '../controllers/tagsController.js';
import * as attachments from '../controllers/attachmentsController.js';
import { getDashboard } from '../controllers/dashboardController.js';
import * as versions from '../controllers/versionsController.js';
import * as account from '../controllers/accountController.js';
import * as dataExport from '../controllers/exportController.js';
import * as security from '../controllers/securityController.js';

const id = z.string().uuid('Invalid id');
const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(255);
// A calendar date as the browser sees it (YYYY-MM-DD), checked to be a real day between 1900 and 2199.
const day = z.string().regex(/^(19|20|21)\d\d-\d\d-\d\d$/, 'Use a date like 2026-12-08')
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'Not a real date');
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
  uploadIntent: z.object({
    name: z.string().min(1, 'File name is required').max(1000),
    type: z.enum(Object.keys(ALLOWED_TYPES), { error: 'Only PNG, JPEG, GIF, WebP images and PDF files are allowed' }),
    size: z.number().int().min(1, 'The file is empty').max(config.maxUploadBytes, 'File is too large (max 10 MB)'),
  }),
  uploadComplete: z.object({ token: z.string().min(1).max(4000) }),
  code: z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }),
  loginCode: z.union([
    z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }),
    z.object({ recoveryCode: z.string().trim().min(10, 'Enter a recovery code').max(20) }),
  ], { error: 'Enter the 6-digit code or a recovery code' }),
  forgotPassword: z.object({ email }),
  daily: z.object({ date: day }),
  dailyRange: z.object({ from: day, to: day }).refine((r) => r.from <= r.to && (Date.parse(r.to) - Date.parse(r.from)) / 864e5 <= 366, 'Choose a range of at most a year'),
  resetPassword: z.object({
    token: z.string().regex(TOKEN_PATTERN, 'This reset link is incomplete. Open it again from the email.'),
    password: newPassword,
  }),
  securityChallenge: z.object({ action: z.enum(['mfa_enable', 'mfa_disable', 'recovery_codes']), password: existingPassword }),
  mfaDisable: z.union([
    z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }),
    z.object({ password: existingPassword, recoveryCode: z.string().trim().min(10).max(20) }),
  ], { error: 'Enter the emailed code, or your password and a recovery code' }),
};

const byId = validate(schemas.params, 'params');
const router = Router();

router.post('/auth/register', rateLimit({ name: 'register' }), validate(schemas.register), auth.register);
router.post('/auth/login', rateLimit({ name: 'login' }), validate(schemas.login), auth.login);
router.post('/auth/logout', auth.logout);
router.get('/auth/features', auth.features);
// Second step of a two-step sign-in. Limited per IP; each challenge also allows only 5 tries.
router.post('/auth/mfa/verify', rateLimit({ name: 'mfa' }), validate(schemas.loginCode), auth.verifyLoginCode);
router.post('/auth/mfa/resend', rateLimit({ name: 'mfa' }), auth.resendLoginCode);
// Forgotten passwords. Requests are limited per IP here and per address in the controller; a reset
// link holds 256 random bits, so the per-IP limit on using one is only a brake on noise.
router.post('/auth/password/forgot', rateLimit({ name: 'password-forgot' }), validate(schemas.forgotPassword), auth.forgotPassword);
router.post('/auth/password/reset', rateLimit({ name: 'password-reset' }), validate(schemas.resetPassword), auth.resetPassword);

// Daily housekeeping, called by Vercel Cron with "Authorization: Bearer <CRON_SECRET>". Disabled
// unless CRON_SECRET is set.
const cronAuthorized = (req) => {
  const expected = Buffer.from(`Bearer ${config.cronSecret}`);
  const given = Buffer.from(req.get('authorization') || '');
  return !!config.cronSecret && given.length === expected.length && crypto.timingSafeEqual(given, expected);
};
router.get('/cron/maintenance', async (req, res) => {
  if (!cronAuthorized(req)) throw new HttpError(401, 'Authentication required');
  res.json({ ok: true, ...(await runMaintenance()) });
});

// Local storage only: where browsers send files when there is no storage service (the token in the
// URL, issued for one key, is the permission).
if (storage.kind === 'local') {
  router.put('/storage/local/:token', express.raw({ type: () => true, limit: config.maxUploadBytes }), (req, res) => storage.receiveUpload(req, res));
}

// Everything below requires a verified session.
router.use(requireAuth);
router.get('/auth/me', auth.me);
router.get('/dashboard', getDashboard);

// Password checks are limited per account, so a stolen session can't be used to guess the password.
const passwordAttempts = rateLimit({ name: 'password', key: (req) => req.userId });
router.patch('/account/profile', blockDemo, validate(schemas.profile), account.updateProfile);
router.patch('/account/preferences', validate(schemas.preferences), account.updatePreferences);
router.post('/account/password', blockDemo, passwordAttempts, validate(schemas.changePassword), account.changePassword);
router.delete('/account', blockDemo, passwordAttempts, validate(schemas.deleteAccount), account.deleteAccount);
router.get('/account/export/summary', dataExport.exportSummary);

// Demo accounts (lib/demo.js) can't change the password, profile, two-step sign-in or other people's
// sessions, or delete the account: their sign-in details are public.
// Security. Each emailed code costs a send, so sends are limited per account as well.
const mailSends = rateLimit({ name: 'mail-send', windowMs: 60 * 60 * 1000, max: 10, key: (req) => req.userId, message: 'Too many emails sent. Please try again later.' });
router.get('/account/security', security.securityOverview);
router.post('/account/security/challenge', blockDemo, passwordAttempts, mailSends, validate(schemas.securityChallenge), security.startSecurityChallenge);
router.post('/account/mfa/enable', blockDemo, passwordAttempts, validate(schemas.code), security.enableMfa);
router.post('/account/mfa/disable', blockDemo, passwordAttempts, validate(schemas.mfaDisable), security.disableMfa);
router.post('/account/mfa/recovery-codes', blockDemo, passwordAttempts, validate(schemas.code), security.regenerateRecoveryCodes);
router.get('/account/sessions', security.listSessions);
router.post('/account/sessions/revoke-others', blockDemo, security.endOtherSessions);
router.delete('/account/sessions/:id', blockDemo, validate(z.object({ id: z.string().uuid('Invalid id') }), 'params'), security.endSession);
router.get('/account/security/events', security.listEvents);
router.get('/account/export', dataExport.exportLimit, dataExport.downloadExport);

router.get('/notes', validate(schemas.noteQuery, 'query'), notes.listNotes);
// Demo accounts are shared by every visitor: counts, note sizes and conflict checks are enforced here.
const demoNotes = demoCountLimit(DEMO_LIMITS.notes, 'notes', (userId) => prisma.note.count({ where: { userId } }));
const demoFolders = demoCountLimit(DEMO_LIMITS.folders, 'folders', (userId) => prisma.folder.count({ where: { userId } }));
const demoTags = demoCountLimit(DEMO_LIMITS.tags, 'tags', (userId) => prisma.tag.count({ where: { userId } }));

router.post('/notes', validate(schemas.noteCreate), demoNotes, demoNoteRules, notes.createNote);
router.delete('/notes/trash', notes.emptyTrash);
router.get('/notes/daily', validate(schemas.dailyRange, 'query'), notes.listDailyNotes);
router.post('/notes/daily', validate(schemas.daily), demoNotes, notes.openDailyNote);
router.get('/notes/:id', byId, notes.getNote);
router.patch('/notes/:id', byId, validate(schemas.noteUpdate), demoNoteRules, notes.updateNote);
router.delete('/notes/:id', byId, notes.trashNote);
router.post('/notes/:id/restore', byId, notes.restoreNote);
router.delete('/notes/:id/permanent', byId, notes.deleteNotePermanently);
router.post('/notes/:id/attachments', byId, upload.single('file'), attachments.uploadAttachment);
router.post('/notes/:id/attachments/uploads', byId, validate(schemas.uploadIntent), attachments.createUpload);
router.post('/notes/:id/attachments/uploads/complete', byId, validate(schemas.uploadComplete), attachments.completeUpload);

const byVersion = validate(schemas.versionParams, 'params');
router.get('/notes/:id/versions', byId, versions.listVersions);
router.get('/notes/:id/versions/:versionId', byVersion, versions.getVersion);
router.post('/notes/:id/versions/:versionId/restore', byVersion, validate(schemas.versionRestore), versions.restoreVersion);

router.get('/attachments/:id/file', byId, attachments.serveAttachment);
router.delete('/attachments/:id', byId, attachments.deleteAttachment);

router.get('/folders', folders.listFolders);
router.post('/folders', validate(schemas.folder), demoFolders, folders.createFolder);
router.patch('/folders/:id', byId, validate(schemas.folderUpdate), folders.updateFolder);
router.delete('/folders/:id', byId, folders.deleteFolder);

router.get('/tags', tags.listTags);
router.post('/tags', validate(schemas.tag), demoTags, tags.createTag);
router.patch('/tags/:id', byId, validate(schemas.tag), tags.updateTag);
router.delete('/tags/:id', byId, tags.deleteTag);

export default router;

import bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/httpError.js';
import { removeFiles } from '../services/noteService.js';
import { clearSession, publicUser, toPublicUser } from './authController.js';
import { startSession } from '../middleware/auth.js';
import { recordEvent } from '../services/security.js';

// Returns the user's current hash once `password` has been verified against it.
export async function verifyPassword(userId, password, field) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  if (!user) throw new HttpError(401, 'Session expired, please log in again');
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    throw new HttpError(400, 'Incorrect password', [{ field, message: 'Incorrect password' }]);
  }
  return user.passwordHash;
}

export async function updateProfile(req, res) {
  const user = await prisma.user.update({ where: { id: req.userId }, data: { name: req.body.name }, select: publicUser });
  res.json({ user: toPublicUser(user) });
}

export async function updatePreferences(req, res) {
  const { theme, notesView } = req.body;
  const user = await prisma.user.update({ where: { id: req.userId }, data: { theme, notesView }, select: publicUser });
  res.json({ user: toPublicUser(user) });
}

/**
 * Changes the password and bumps tokenVersion in one update, which signs out every existing session.
 * This device gets a fresh session; its old token is dead like all the others. Updating only if the
 * hash is still the one just verified means that of two simultaneous changes only one can win.
 */
export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  const currentHash = await verifyPassword(req.userId, currentPassword, 'currentPassword');
  if (await bcrypt.compare(newPassword, currentHash)) {
    const message = 'Choose a password different from your current one';
    throw new HttpError(400, message, [{ field: 'newPassword', message }]);
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  let user;
  try {
    user = await prisma.user.update({
      where: { id: req.userId, passwordHash: currentHash },
      data: { passwordHash, tokenVersion: { increment: 1 } },
      select: { tokenVersion: true },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      throw new HttpError(409, 'Your password was just changed elsewhere. Log in again and retry.');
    }
    throw err;
  }
  // Every other session died with the token version; mark them ended in the session list too.
  // Outstanding reset links and half-finished two-step sign-ins (started with the old password) die too.
  const now = new Date();
  await prisma.$transaction([
    prisma.userSession.updateMany({ where: { userId: req.userId, revokedAt: null }, data: { revokedAt: now } }),
    prisma.passwordResetToken.updateMany({ where: { userId: req.userId, usedAt: null }, data: { usedAt: now } }),
    prisma.authChallenge.updateMany({ where: { userId: req.userId, purpose: 'login', consumedAt: null }, data: { consumedAt: now } }),
  ]);
  await startSession(req, res, { id: req.userId, tokenVersion: user.tokenVersion });
  await recordEvent(req.userId, 'password_changed', req);
  res.json({ ok: true });
}

/**
 * Permanently deletes the account. Notes, folders, tags, versions and attachment rows go with the user
 * through foreign-key cascades, all in one transaction, so a failure leaves everything in place.
 * Holding the user row locked means a simultaneous upload can't slip in between listing the files and
 * deleting the rows: its insert waits for this commit, fails, and removes its own file.
 * Files are removed only after the commit, so a crash can leave orphaned files but never a surviving
 * account with missing files. scripts/cleanup-orphan-files.mjs clears any leftovers.
 */
export async function deleteAccount(req, res) {
  const { userId } = req;
  await verifyPassword(userId, req.body.password, 'password');

  const files = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const attachments = await tx.attachment.findMany({ where: { userId }, select: { storedName: true } });
    await tx.user.delete({ where: { id: userId } });
    // Every token is already dead (no such user); this also records the one in use.
    await tx.revokedToken.upsert({
      where: { jti: req.token.jti },
      create: { jti: req.token.jti, expiresAt: new Date(req.token.exp * 1000) },
      update: {},
    });
    return attachments.map((a) => a.storedName);
  }, { maxWait: 10_000, timeout: 60_000 });

  await removeFiles(files);
  clearSession(res);
  res.json({ ok: true });
}

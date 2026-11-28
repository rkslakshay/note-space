import crypto from 'node:crypto';
import { config } from '../config.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/httpError.js';
import { mail, templates } from '../lib/mail.js';
import { recordEvent } from './security.js';

// Reset links: 32 random bytes (256 bits) in the link, only an HMAC of them in the database (keyed
// from JWT_SECRET, so a copy of the database alone can't be turned into working links).
export const RESET_TTL_MS = 30 * 60 * 1000;
const RESET_KEY = crypto.createHmac('sha256', config.jwtSecret).update('notespace-password-reset').digest();
export const hashResetToken = (token) => crypto.createHmac('sha256', RESET_KEY).update(String(token)).digest('hex');
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

// The token goes in the URL fragment: browsers never send it to a server, so it stays out of access
// logs, proxies and Referer headers. The reset page reads it and removes it from the address bar.
const resetUrl = (token) => `${config.clientOrigin}/reset-password#token=${token}`;

/**
 * Emails a reset link if `email` belongs to an account; does nothing otherwise. Requesting a new link
 * makes earlier ones stop working. Never throws: the caller answers the same way in every case.
 */
export async function sendResetLink(email, req) {
  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, name: true, email: true } });
    if (!user) return;
    const token = crypto.randomBytes(32).toString('base64url');
    await prisma.$transaction([
      prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
      prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: hashResetToken(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) } }),
    ]);
    await recordEvent(user.id, 'password_reset_requested', req);
    await mail.send({ to: user.email, ...templates.passwordReset(user.name, resetUrl(token)) });
  } catch (err) {
    // The message never contains the link: it is only in the email body.
    console.error(`Password reset email not sent: ${err.message}`);
  }
}

const invalidLink = () => new HttpError(400, 'This reset link has expired or has already been used. Ask for a new one.', [{ field: 'token', reason: 'invalid' }]);

// Is this link worth checking further? (Cheap pre-check; the final check is the atomic one below.)
export async function findUsableToken(token) {
  const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashResetToken(token) }, select: { userId: true, usedAt: true, expiresAt: true } });
  if (!row || row.usedAt || row.expiresAt <= new Date()) throw invalidLink();
  return row;
}

/**
 * Uses a reset link and sets the new password, in one transaction that holds the account's row
 * locked. Inside it, the link is marked used by a conditional update (still unused and unexpired),
 * so of two simultaneous uses of one link exactly one wins; and because the lock serialises resets of
 * the same account, a second link used at the same moment finds itself invalidated by the first.
 * Every other way in dies with it: all reset links, the token version (every signed-in token), the
 * session list and any half-finished two-step sign-in.
 */
export async function resetPassword({ token, userId, passwordHash }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const used = await tx.$queryRaw`
      UPDATE "PasswordResetToken" SET "usedAt" = (now() AT TIME ZONE 'UTC')
      WHERE "tokenHash" = ${hashResetToken(token)} AND "userId" = ${userId} AND "usedAt" IS NULL AND "expiresAt" > (now() AT TIME ZONE 'UTC')
      RETURNING "id"`;
    if (!used.length) throw invalidLink();
    const now = new Date();
    await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
    const user = await tx.user.update({ where: { id: userId }, data: { passwordHash, tokenVersion: { increment: 1 } }, select: { id: true, name: true, email: true } });
    await tx.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    await tx.authChallenge.updateMany({ where: { userId, consumedAt: null }, data: { consumedAt: now } });
    return user;
  }, { maxWait: 10_000, timeout: 20_000 });
}

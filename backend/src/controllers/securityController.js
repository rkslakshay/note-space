import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { HttpError, notFound } from '../lib/httpError.js';
import { mail, templates } from '../lib/mail.js';
import { revokeSession, startSession } from '../middleware/auth.js';
import { verifyPassword } from './accountController.js';
import { publicUser, toPublicUser } from './authController.js';
import {
  checkChallenge, consumeChallenge, issueChallenge, maskEmail, openChallenge, recordEvent, replaceRecoveryCodes,
  resendChallenge, useRecoveryCode,
} from '../services/security.js';

const NO_MAIL = 'Email isn’t set up on this NoteSpace server, so codes can’t be sent. Ask its administrator to configure an email provider.';
const NOT_SENT = 'We couldn’t send the email just now. Please try again in a few minutes.';

async function currentUser(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new HttpError(401, 'Session expired, please log in again');
  return user;
}

function requireMail() {
  if (!mail.available) throw new HttpError(503, NO_MAIL);
}

// Sends (or re-sends, after the cooldown) the code for an open challenge of `purpose`, or starts one.
async function sendCode({ user, purpose, email, message }) {
  requireMail();
  const open = await openChallenge(user.id, purpose);
  const result = open && open.email === email
    ? await resendChallenge(open, message)
    : await issueChallenge({ userId: user.id, purpose, email, message });
  if (!result.sent) throw new HttpError(503, NOT_SENT);
  return { email: maskEmail(email), expiresAt: result.expiresAt, resendAvailableAt: result.resendAvailableAt };
}

// Checks the code for the newest open challenge of `purpose` and uses it up.
async function useCode(userId, purpose, code) {
  const open = await openChallenge(userId, purpose);
  if (!open) throw new HttpError(400, 'There is no code waiting. Ask for a new one.', [{ field: 'code', reason: 'missing' }]);
  const challenge = await checkChallenge({ id: open.id, purpose, userId, code });
  await consumeChallenge(challenge.id);
  return challenge;
}

export async function securityOverview(req, res) {
  const user = await currentUser(req.userId);
  const [recoveryCodesRemaining, pendingChange] = await Promise.all([
    prisma.recoveryCode.count({ where: { userId: user.id, usedAt: null } }),
    openChallenge(user.id, 'change_email'),
  ]);
  res.json({
    security: {
      email: user.email,
      emailVerified: !!user.emailVerifiedAt,
      mfaEnabled: user.mfaEnabled,
      recoveryCodesRemaining,
      emailDelivery: mail.available,
      pendingEmail: pendingChange ? maskEmail(pendingChange.email) : null,
    },
  });
}

// --- Email verification ---

export async function sendVerificationCode(req, res) {
  const user = await currentUser(req.userId);
  if (user.emailVerifiedAt) throw new HttpError(400, 'Your email address is already verified.');
  res.json(await sendCode({ user, purpose: 'verify_email', email: user.email, message: (code) => templates.verifyEmail(user.name, code) }));
}

export async function verifyEmail(req, res) {
  const user = await currentUser(req.userId);
  const challenge = await useCode(user.id, 'verify_email', req.body.code);
  // Only the address the code was sent to can be verified (it may have changed in the meantime).
  const { count } = await prisma.user.updateMany({ where: { id: user.id, email: challenge.email }, data: { emailVerifiedAt: new Date() } });
  if (!count) throw new HttpError(409, 'Your email address changed after this code was sent. Ask for a new one.');
  await recordEvent(user.id, 'email_verified', req);
  const updated = await prisma.user.findUnique({ where: { id: user.id }, select: publicUser });
  res.json({ user: toPublicUser(updated) });
}

// --- Changing the email address: confirmed with a code sent to the new address ---

export async function startEmailChange(req, res) {
  const user = await currentUser(req.userId);
  await verifyPassword(user.id, req.body.password, 'password');
  const { newEmail } = req.body;
  if (newEmail === user.email) throw new HttpError(400, 'That is already your email address.', [{ field: 'newEmail', message: 'That is already your email address.' }]);
  if (await prisma.user.findUnique({ where: { email: newEmail }, select: { id: true } })) {
    throw new HttpError(409, 'That email address is already used by another account.', [{ field: 'newEmail', message: 'That email address is already used by another account.' }]);
  }
  const result = await sendCode({ user, purpose: 'change_email', email: newEmail, message: (code) => templates.changeEmail(user.name, code) });
  // Tell the current address too, so a takeover attempt doesn't go unnoticed (best effort).
  mail.send({ to: user.email, ...templates.emailChangeRequested(user.name, newEmail) }).catch((err) => console.error(`Email change notice not sent: ${err.message}`));
  res.json(result);
}

export async function confirmEmailChange(req, res) {
  const user = await currentUser(req.userId);
  const challenge = await useCode(user.id, 'change_email', req.body.code);
  try {
    await prisma.user.update({ where: { id: user.id }, data: { email: challenge.email, emailVerifiedAt: new Date() } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new HttpError(409, 'That email address was taken by another account in the meantime.');
    }
    throw err;
  }
  await recordEvent(user.id, 'email_changed', req);
  mail.send({ to: user.email, ...templates.emailChanged(user.name, challenge.email) }).catch((err) => console.error(`Email changed notice not sent: ${err.message}`));
  const updated = await prisma.user.findUnique({ where: { id: user.id }, select: publicUser });
  res.json({ user: toPublicUser(updated) });
}

// --- Two-step sign-in and recovery codes. Changes need the password and a fresh emailed code. ---

const ACTIONS = {
  mfa_enable: { needs: false, describe: 'turn on two-step sign-in' },
  mfa_disable: { needs: true, describe: 'turn off two-step sign-in' },
  recovery_codes: { needs: true, describe: 'create new recovery codes' },
};

export async function startSecurityChallenge(req, res) {
  const { action, password } = req.body;
  const user = await currentUser(req.userId);
  await verifyPassword(user.id, password, 'password');
  if (!user.emailVerifiedAt) throw new HttpError(400, 'Verify your email address first: the codes are sent there.');
  if (ACTIONS[action].needs !== user.mfaEnabled) {
    throw new HttpError(409, user.mfaEnabled ? 'Two-step sign-in is already on.' : 'Two-step sign-in is off.');
  }
  res.json(await sendCode({ user, purpose: action, email: user.email, message: (code) => templates.stepUp(user.name, code, ACTIONS[action].describe) }));
}

export async function enableMfa(req, res) {
  const user = await currentUser(req.userId);
  if (user.mfaEnabled) throw new HttpError(409, 'Two-step sign-in is already on.');
  const challenge = await useCode(user.id, 'mfa_enable', req.body.code);
  if (challenge.email !== user.email || !user.emailVerifiedAt) throw new HttpError(409, 'Your email address changed. Please start again.');
  const recoveryCodes = await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { mfaEnabled: true } });
    return replaceRecoveryCodes(tx, user.id);
  });
  await recordEvent(user.id, 'mfa_enabled', req);
  res.json({ recoveryCodes });
}

// With the emailed code, or (if that email can't be reached) the password plus a recovery code.
export async function disableMfa(req, res) {
  const user = await currentUser(req.userId);
  if (!user.mfaEnabled) throw new HttpError(409, 'Two-step sign-in is already off.');
  const { code, password, recoveryCode } = req.body;
  if (recoveryCode) {
    await verifyPassword(user.id, password || '', 'password');
    if (!(await useRecoveryCode(user.id, recoveryCode))) {
      throw new HttpError(400, 'That recovery code isn’t valid, or it has already been used.', [{ field: 'recoveryCode', reason: 'incorrect' }]);
    }
    await recordEvent(user.id, 'recovery_code_used', req);
  } else {
    await useCode(user.id, 'mfa_disable', code);
  }
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false } }),
    prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
  ]);
  await recordEvent(user.id, 'mfa_disabled', req);
  res.json({ ok: true });
}

export async function regenerateRecoveryCodes(req, res) {
  const user = await currentUser(req.userId);
  if (!user.mfaEnabled) throw new HttpError(409, 'Turn on two-step sign-in first.');
  await useCode(user.id, 'recovery_codes', req.body.code);
  const recoveryCodes = await prisma.$transaction((tx) => replaceRecoveryCodes(tx, user.id));
  await recordEvent(user.id, 'recovery_codes_regenerated', req);
  res.json({ recoveryCodes });
}

// --- Sessions ---

export async function listSessions(req, res) {
  const sessions = await prisma.userSession.findMany({
    where: { userId: req.userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: 'desc' },
    select: { id: true, userAgent: true, createdAt: true, lastSeenAt: true },
  });
  res.json({ sessions: sessions.map((s) => ({ ...s, current: s.id === req.token.jti })) });
}

export async function endSession(req, res) {
  const session = await prisma.userSession.findFirst({ where: { id: req.params.id, userId: req.userId, revokedAt: null } });
  if (!session) throw notFound('Session');
  await revokeSession(session.id, session.expiresAt);
  await recordEvent(req.userId, 'session_revoked', req);
  res.json({ ok: true, current: session.id === req.token.jti });
}

// Signs out every other device, including sessions from before sessions were listed: the token
// version changes, so all older tokens stop working. This device gets a new session.
export async function endOtherSessions(req, res) {
  const user = await prisma.user.update({ where: { id: req.userId }, data: { tokenVersion: { increment: 1 } }, select: { id: true, tokenVersion: true } });
  await prisma.userSession.updateMany({ where: { userId: req.userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await startSession(req, res, user);
  await recordEvent(req.userId, 'sessions_revoked', req);
  res.json({ ok: true });
}

export async function listEvents(req, res) {
  const events = await prisma.securityEvent.findMany({
    where: { userId: req.userId }, orderBy: { createdAt: 'desc' }, take: 50,
    select: { id: true, type: true, userAgent: true, createdAt: true },
  });
  res.json({ events });
}

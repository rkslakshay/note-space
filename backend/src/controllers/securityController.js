import { prisma } from '../lib/prisma.js';
import { HttpError, notFound } from '../lib/httpError.js';
import { mail, templates } from '../lib/mail.js';
import { revokeSession, startSession } from '../middleware/auth.js';
import { verifyPassword } from './accountController.js';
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
  const recoveryCodesRemaining = await prisma.recoveryCode.count({ where: { userId: user.id, usedAt: null } });
  res.json({
    security: {
      email: user.email,
      mfaEnabled: user.mfaEnabled,
      recoveryCodesRemaining,
      emailDelivery: mail.available,
    },
  });
}

// --- Two-step sign-in and recovery codes. Changes need the password and a fresh code emailed to the
// account's address, so turning it on also shows that address can receive the codes. ---

const ACTIONS = {
  mfa_enable: { needs: false, describe: 'turn on two-step sign-in' },
  mfa_disable: { needs: true, describe: 'turn off two-step sign-in' },
  recovery_codes: { needs: true, describe: 'create new recovery codes' },
};

export async function startSecurityChallenge(req, res) {
  const { action, password } = req.body;
  const user = await currentUser(req.userId);
  await verifyPassword(user.id, password, 'password');
  if (ACTIONS[action].needs !== user.mfaEnabled) {
    throw new HttpError(409, user.mfaEnabled ? 'Two-step sign-in is already on.' : 'Two-step sign-in is off.');
  }
  res.json(await sendCode({ user, purpose: action, email: user.email, message: (code) => templates.stepUp(user.name, code, ACTIONS[action].describe) }));
}

export async function enableMfa(req, res) {
  const user = await currentUser(req.userId);
  if (user.mfaEnabled) throw new HttpError(409, 'Two-step sign-in is already on.');
  // The code reaching the inbox is what shows two-step sign-in will work for this account.
  await useCode(user.id, 'mfa_enable', req.body.code);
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

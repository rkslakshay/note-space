import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/httpError.js';
import { mail, templates } from '../lib/mail.js';
import { COOKIE_NAME, cookieOptions, readToken, revokeSession, startSession, verifyToken } from '../middleware/auth.js';
import {
  CODE_TTL_MS, checkChallenge, consumeChallenge, issueChallenge, maskEmail, recordEvent, resendChallenge, secretMatches, useRecoveryCode,
} from '../services/security.js';
import { attemptLimiter } from '../middleware/rateLimit.js';
import { config } from '../config.js';

export const publicUser = { id: true, name: true, email: true, createdAt: true, theme: true, notesView: true, emailVerifiedAt: true, mfaEnabled: true };
export const toPublicUser = ({ id, name, email, createdAt, theme, notesView, emailVerifiedAt, mfaEnabled }) => ({
  id, name, email, createdAt, preferences: { theme, notesView }, emailVerified: !!emailVerifiedAt, mfaEnabled: !!mfaEnabled,
});

// Between the password and the second step, the login is tied to this browser by an httpOnly cookie
// holding the challenge id and a random secret. Without it, a code alone can't finish a login.
const MFA_COOKIE = 'ns_mfa';
const mfaCookieOptions = { httpOnly: true, sameSite: 'strict', secure: config.isProd, path: '/api/auth', maxAge: CODE_TTL_MS };
const clearMfaCookie = (res) => { const { maxAge, ...opts } = mfaCookieOptions; res.clearCookie(MFA_COOKIE, opts); };
const restart = () => new HttpError(400, 'This sign-in attempt has expired. Please log in again.', [{ field: 'code', reason: 'restart' }]);
// Compared against when the email is unknown so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('notespace-timing-equaliser', 12);

// Limits guesses at one account from any number of IPs (the route's limiter is per IP). Keyed by the
// submitted email whether or not it exists, so the limit doesn't reveal which accounts do. The cost: someone
// who knows an email can keep its owner out for the window. Existing sessions aren't affected.
const loginAttempts = attemptLimiter({ name: 'login-account', max: config.loginAccountLimit });

export function clearSession(res) {
  const { maxAge, ...opts } = cookieOptions;
  res.clearCookie(COOKIE_NAME, opts);
}

export async function register(req, res) {
  const { name, email, password } = req.body;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new HttpError(409, 'An account with this email already exists');
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({ data: { name, email, passwordHash }, select: publicUser });
  await startSession(req, res, user);
  // Ask the new user to confirm their address. Email may be unavailable (no provider configured);
  // the account works anyway, but email-based security stays off until the address is verified.
  let verification = { sent: false };
  if (mail.available) {
    const { sent, expiresAt, resendAvailableAt } = await issueChallenge({
      userId: user.id, purpose: 'verify_email', email: user.email, message: (code) => templates.verifyEmail(user.name, code),
    });
    verification = { sent, expiresAt, resendAvailableAt };
  }
  res.status(201).json({ user: toPublicUser(user), verification });
}

export async function login(req, res) {
  const { email, password } = req.body;
  const retryAfter = await loginAttempts.take(email);
  if (retryAfter) {
    res.setHeader('Retry-After', retryAfter);
    throw new HttpError(429, 'Too many login attempts for this account. Please try again later.');
  }
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) {
    if (user) await recordEvent(user.id, 'login_failed', req);
    throw new HttpError(401, 'Invalid email or password');
  }
  await loginAttempts.clear(email);

  // Two-step sign-in: no session yet, only a challenge bound to this browser. The code goes to the
  // account's verified address; recovery codes work even if that email can't be received.
  if (user.mfaEnabled) {
    const secret = crypto.randomBytes(32).toString('base64url');
    const { challenge, sent, expiresAt, resendAvailableAt } = await issueChallenge({
      userId: user.id, purpose: 'login', email: user.email, secret, message: (code) => templates.login(user.name, code),
    });
    res.cookie(MFA_COOKIE, `${challenge.id}.${secret}`, mfaCookieOptions);
    await recordEvent(user.id, 'mfa_challenge', req);
    return res.json({ mfaRequired: true, method: 'email', email: maskEmail(user.email), emailSent: sent, expiresAt, resendAvailableAt });
  }

  await startSession(req, res, user);
  await recordEvent(user.id, 'login_success', req);
  res.json({ user: toPublicUser(user) });
}

function pendingLogin(req) {
  const [id, secret] = String(req.cookies?.[MFA_COOKIE] || '').split('.');
  if (!/^[0-9a-f-]{36}$/.test(id || '') || !secret) throw restart();
  return { id, secret };
}

// Second step of a two-step sign-in: an emailed code or a recovery code. Only now is a session issued.
export async function verifyLoginCode(req, res) {
  const { id, secret } = pendingLogin(req);
  const { code, recoveryCode } = req.body;
  let challenge;
  try {
    challenge = await checkChallenge({ id, purpose: 'login', secret, code: recoveryCode ? undefined : code });
  } catch (err) {
    const reason = err.details?.[0]?.reason;
    if (reason === 'incorrect' || reason === 'locked') {
      const found = await prisma.authChallenge.findUnique({ where: { id }, select: { userId: true } });
      if (found) await recordEvent(found.userId, 'mfa_failed', req);
    }
    throw err;
  }
  if (recoveryCode && !(await useRecoveryCode(challenge.userId, recoveryCode))) {
    await recordEvent(challenge.userId, 'mfa_failed', req);
    throw new HttpError(400, 'That recovery code isn’t valid, or it has already been used.', [{ field: 'recoveryCode', reason: 'incorrect' }]);
  }
  await consumeChallenge(challenge.id);
  const user = await prisma.user.findUnique({ where: { id: challenge.userId } });
  if (!user) throw new HttpError(401, 'Account no longer exists');
  clearMfaCookie(res);
  await startSession(req, res, user);
  await recordEvent(user.id, recoveryCode ? 'recovery_code_used' : 'mfa_success', req);
  await recordEvent(user.id, 'login_success', req);
  const remaining = recoveryCode ? await prisma.recoveryCode.count({ where: { userId: user.id, usedAt: null } }) : undefined;
  res.json({ user: toPublicUser(user), ...(recoveryCode ? { recoveryCodesRemaining: remaining } : {}) });
}

export async function resendLoginCode(req, res) {
  const { id, secret } = pendingLogin(req);
  const challenge = await prisma.authChallenge.findUnique({ where: { id }, include: { user: { select: { name: true } } } });
  const valid = challenge && challenge.purpose === 'login' && !challenge.consumedAt && challenge.expiresAt > new Date() && secretMatches(secret, challenge.secretHash);
  if (!valid) throw restart();
  const result = await resendChallenge(challenge, (code) => templates.login(challenge.user.name, code));
  res.json({ emailSent: result.sent, expiresAt: result.expiresAt, resendAvailableAt: result.resendAvailableAt });
}

// Revoke the current token server-side so a copied cookie stops working too.
export async function logout(req, res) {
  const payload = verifyToken(readToken(req) || '');
  if (payload) await revokeSession(payload.jti, new Date(payload.exp * 1000));
  clearSession(res);
  clearMfaCookie(res);
  res.json({ ok: true });
}

export async function me(req, res) {
  const user = await prisma.user.findUnique({ where: { id: req.userId }, select: publicUser });
  if (!user) throw new HttpError(401, 'Account no longer exists');
  res.json({ user: toPublicUser(user) });
}

// What this server can do, for the sign-up and sign-in screens (no account details).
export function features(_req, res) {
  res.json({ features: { emailDelivery: mail.available } });
}

export function purgeExpiredRevocations() {
  return prisma.revokedToken.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}

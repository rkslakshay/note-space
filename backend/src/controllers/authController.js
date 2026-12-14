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
import { background, sleep } from '../lib/background.js';
import { findUsableToken, resetPassword as applyReset, sendResetLink } from '../services/passwordReset.js';
import { config } from '../config.js';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, demoEnabled, isDemoEmail } from '../lib/demo.js';

export const publicUser = { id: true, name: true, email: true, createdAt: true, theme: true, notesView: true, mfaEnabled: true };
export const toPublicUser = ({ id, name, email, createdAt, theme, notesView, mfaEnabled }) => ({
  id, name, email, createdAt, preferences: { theme, notesView }, mfaEnabled: !!mfaEnabled, isDemo: isDemoEmail(email),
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
  // Demo addresses are reserved: an account under one would be shown and treated as a shared demo.
  if (isDemoEmail(email)) throw new HttpError(400, 'This address is reserved for demo accounts.', [{ field: 'email', reason: 'reserved' }]);
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new HttpError(409, 'An account with this email already exists');
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({ data: { name, email, passwordHash }, select: publicUser });
  // Signed in straight away: there is no email verification step.
  await startSession(req, res, user);
  rememberDevice(res, user.email);
  res.status(201).json({ user: toPublicUser(user) });
}

export async function login(req, res) {
  const { email, password } = req.body;
  const demo = isDemoEmail(email);
  // Demo accounts only work while the server offers them (their password is public).
  if (demo && !demoEnabled()) throw new HttpError(401, 'Invalid email or password');
  // Their password is public, so the per-account limit would only let anyone lock visitors out of the
  // demo; the per-IP limit on the route still applies.
  const retryAfter = demo ? 0 : await loginAttempts.take(email);
  if (retryAfter) {
    res.setHeader('Retry-After', retryAfter);
    throw new HttpError(429, 'Too many login attempts for this account. Please try again later.');
  }
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) {
    // Left running after the reply (kept alive with waitUntil on Vercel): an extra write only for
    // existing accounts would otherwise make them answer measurably slower.
    if (user) await background(recordEvent(user.id, 'login_failed', req));
    throw new HttpError(401, 'Invalid email or password');
  }
  await loginAttempts.clear(email);

  // Two-step sign-in: no session yet, only a challenge bound to this browser. The code goes to the
  // account's email address; recovery codes work even if that email can't be received.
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
  rememberDevice(res, user.email);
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
  rememberDevice(res, user.email);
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
export async function features(_req, res) {
  res.json({ features: { emailDelivery: mail.available, demoAccounts: await availableDemoAccounts() } });
}

// The demo accounts that exist on this server (run `npm run demo:seed` to create them), with their
// public sign-in details. Empty when demo accounts are turned off.
async function availableDemoAccounts() {
  if (!demoEnabled()) return [];
  const found = await prisma.user.findMany({ where: { email: { in: DEMO_ACCOUNTS.map((a) => a.email) } }, select: { email: true } });
  const existing = new Set(found.map((u) => u.email));
  return DEMO_ACCOUNTS.filter((a) => existing.has(a.email))
    .map(({ email, name, role, description }) => ({ email, name, role, description, password: DEMO_PASSWORD }));
}

// --- Forgotten passwords ---

// Every answer takes this long, whether or not the email has an account (and however long sending
// takes), so neither the reply nor its timing says which addresses are registered.
const RESET_REPLY_MS = 1000;
const HOUR = 60 * 60 * 1000;
const NO_RESET = 'Password reset by email isn’t available on this NoteSpace server. Ask its administrator to set up email.';
const TOO_MANY_RESETS = 'Too many reset requests for this address. Please try again later.';

/**
 * Reset requests are limited per address, counted whether or not it has an account (so a limit
 * reveals nothing), in three buckets:
 * - per address and IP (3 an hour): someone hammering an address only uses up their own allowance;
 * - per address overall (10 an hour): caps how much mail any number of IPs can send to one inbox;
 * - per address on a device that has signed in to that account (3 an hour, separate): such a device
 *   carries the ns_device cookie, so its owner can still get a link even while others have used up
 *   the overall allowance.
 * The route also limits requests per IP across all addresses.
 */
const resetPerIp = attemptLimiter({ name: 'reset-email-ip', windowMs: HOUR, max: 3 });
const resetTotal = attemptLimiter({ name: 'reset-email', windowMs: HOUR, max: 10 });
const resetFromDevice = attemptLimiter({ name: 'reset-device', windowMs: HOUR, max: 3 });

// A device marker set when a browser signs in: an HMAC of the account's email (keyed from JWT_SECRET),
// so it can't be forged and reveals nothing. It only selects the rate-limit bucket above.
const DEVICE_COOKIE = 'ns_device';
const DEVICE_KEY = crypto.createHmac('sha256', config.jwtSecret).update('notespace-device').digest();
const deviceMark = (email) => crypto.createHmac('sha256', DEVICE_KEY).update(String(email).toLowerCase()).digest('base64url');
const deviceCookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.isProd, path: '/api/auth', maxAge: 180 * 24 * 60 * 60 * 1000 };
export const rememberDevice = (res, email) => res.cookie(DEVICE_COOKIE, deviceMark(email), deviceCookieOptions);
const isKnownDevice = (req, email) => {
  const given = String(req.cookies?.[DEVICE_COOKIE] || '');
  const expected = deviceMark(email);
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
};

async function takeResetAllowance(req, email) {
  if (isKnownDevice(req, email)) return resetFromDevice.take(email);
  return (await resetPerIp.take(`${email} ${req.ip}`)) || resetTotal.take(email);
}

export async function forgotPassword(req, res) {
  if (!mail.available) throw new HttpError(503, NO_RESET);
  const { email } = req.body;
  if (isDemoEmail(email)) throw new HttpError(400, 'Demo accounts don’t have a password to reset. Their sign-in details are on the login page.');
  const retryAfter = await takeResetAllowance(req, email);
  if (retryAfter) {
    res.setHeader('Retry-After', retryAfter);
    throw new HttpError(429, TOO_MANY_RESETS);
  }
  // Sending runs alongside the fixed wait. If it is slower, it carries on after the reply, kept alive
  // with waitUntil on Vercel (or, without that, finished before replying: see lib/background.js).
  const work = sendResetLink(email, req);
  await Promise.all([sleep(RESET_REPLY_MS), background(work)]);
  res.status(202).json({ ok: true, expiresInMinutes: 30 });
}

// Sets a new password from a reset link, then signs out everywhere: the user logs in again with it.
export async function resetPassword(req, res) {
  const { token, password } = req.body;
  const { userId } = await findUsableToken(token);
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await applyReset({ token, userId, passwordHash });
  clearSession(res);
  clearMfaCookie(res);
  await loginAttempts.clear(user.email);
  await recordEvent(user.id, 'password_reset', req);
  // Sent before answering (nothing here depends on timing), so it can't be lost when the function ends.
  try {
    await mail.send({ to: user.email, ...templates.passwordChanged(user.name) });
  } catch (err) {
    console.error(`Password reset notice not sent: ${err.message}`);
  }
  res.json({ ok: true });
}

export function purgeExpiredRevocations() {
  return prisma.revokedToken.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}

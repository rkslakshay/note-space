import bcrypt from 'bcrypt';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/httpError.js';
import { COOKIE_NAME, cookieOptions, readToken, signToken, verifyToken } from '../middleware/auth.js';
import { attemptLimiter } from '../middleware/rateLimit.js';
import { config } from '../config.js';

export const publicUser = { id: true, name: true, email: true, createdAt: true, theme: true, notesView: true };
export const toPublicUser = ({ id, name, email, createdAt, theme, notesView }) => ({
  id, name, email, createdAt, preferences: { theme, notesView },
});
// Compared against when the email is unknown so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('notespace-timing-equaliser', 12);

// Limits guesses at one account from any number of IPs (the route's limiter is per IP). Keyed by the
// submitted email whether or not it exists, so the limit doesn't reveal which accounts do. The cost: someone
// who knows an email can keep its owner out for the window. Existing sessions aren't affected.
const loginAttempts = attemptLimiter({ name: 'login-account', max: config.loginAccountLimit });

export function setSession(res, userId, tokenVersion = 0) {
  res.cookie(COOKIE_NAME, signToken(userId, tokenVersion), cookieOptions);
}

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
  setSession(res, user.id);
  res.status(201).json({ user: toPublicUser(user) });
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
  if (!user || !ok) throw new HttpError(401, 'Invalid email or password');
  await loginAttempts.clear(email);
  setSession(res, user.id, user.tokenVersion);
  res.json({ user: toPublicUser(user) });
}

// Revoke the current token server-side so a copied cookie stops working too.
export async function logout(req, res) {
  const payload = verifyToken(readToken(req) || '');
  if (payload) {
    await prisma.revokedToken.upsert({
      where: { jti: payload.jti },
      create: { jti: payload.jti, expiresAt: new Date(payload.exp * 1000) },
      update: {},
    });
  }
  clearSession(res);
  res.json({ ok: true });
}

export async function me(req, res) {
  const user = await prisma.user.findUnique({ where: { id: req.userId }, select: publicUser });
  if (!user) throw new HttpError(401, 'Account no longer exists');
  res.json({ user: toPublicUser(user) });
}

export function purgeExpiredRevocations() {
  return prisma.revokedToken.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}

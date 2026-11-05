import bcrypt from 'bcrypt';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/httpError.js';
import { COOKIE_NAME, cookieOptions, readToken, signToken, verifyToken } from '../middleware/auth.js';

const publicUser = { id: true, name: true, email: true, createdAt: true };
// Compared against when the email is unknown so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('notespace-timing-equaliser', 12);

function setSession(res, userId) {
  res.cookie(COOKIE_NAME, signToken(userId), cookieOptions);
}

export async function register(req, res) {
  const { name, email, password } = req.body;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new HttpError(409, 'An account with this email already exists');
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({ data: { name, email, passwordHash }, select: publicUser });
  setSession(res, user.id);
  res.status(201).json({ user });
}

export async function login(req, res) {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'Invalid email or password');
  setSession(res, user.id);
  res.json({ user: { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt } });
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
  const { maxAge, ...opts } = cookieOptions;
  res.clearCookie(COOKIE_NAME, opts);
  res.json({ ok: true });
}

export async function me(req, res) {
  const user = await prisma.user.findUnique({ where: { id: req.userId }, select: publicUser });
  if (!user) throw new HttpError(401, 'Account no longer exists');
  res.json({ user });
}

export function purgeExpiredRevocations() {
  return prisma.revokedToken.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}

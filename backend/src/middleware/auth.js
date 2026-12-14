import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/httpError.js';
import { isDemoEmail, sessionLifetimeFor } from '../lib/demo.js';

export const COOKIE_NAME = 'ns_token';
const ALGORITHM = 'HS256';

// Starts a signed-in session: a token in the httpOnly cookie and a row that lists it (id = the jti).
export async function startSession(req, res, user) {
  const jti = crypto.randomUUID();
  // Shared demo accounts get short sessions (lib/demo.js); everyone else config.jwtExpiresIn.
  const token = jwt.sign({ sub: user.id, ver: user.tokenVersion ?? 0 }, config.jwtSecret, {
    algorithm: ALGORITHM, expiresIn: sessionLifetimeFor(user.email), jwtid: jti,
  });
  const { exp } = jwt.decode(token);
  await prisma.userSession.create({
    data: { id: jti, userId: user.id, userAgent: String(req.get('user-agent') || '').slice(0, 200), expiresAt: new Date(exp * 1000) },
  });
  res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: exp * 1000 - Date.now() });
  return jti;
}

// Ends one session: its token is refused from now on (revocation list) and it leaves the session list.
export async function revokeSession(jti, expiresAt) {
  await prisma.revokedToken.upsert({ where: { jti }, create: { jti, expiresAt }, update: {} });
  await prisma.userSession.updateMany({ where: { id: jti, revokedAt: null }, data: { revokedAt: new Date() } });
}

export const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: config.isProd,
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: '/',
};

export function readToken(req) {
  const header = req.headers.authorization;
  return req.cookies?.[COOKIE_NAME] || (header?.startsWith('Bearer ') ? header.slice(7) : null);
}

// Returns the verified payload or null. Only HS256 tokens with a subject and id are accepted.
export function verifyToken(token) {
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: [ALGORITHM] });
    return typeof payload.sub === 'string' && typeof payload.jti === 'string' ? payload : null;
  } catch {
    return null;
  }
}

// Identity comes only from the verified token, never from request bodies or params.
export async function requireAuth(req, _res, next) {
  const token = readToken(req);
  if (!token) return next(new HttpError(401, 'Authentication required'));
  const payload = verifyToken(token);
  if (!payload) return next(new HttpError(401, 'Session expired, please log in again'));
  // A token dies when it was logged out (jti), its password was changed (ver) or its account was deleted.
  // Tokens issued before `ver` existed count as version 0.
  const [revoked, user] = await Promise.all([
    prisma.revokedToken.findUnique({ where: { jti: payload.jti }, select: { jti: true } }),
    prisma.user.findUnique({ where: { id: payload.sub }, select: { tokenVersion: true, email: true } }),
  ]);
  if (revoked || !user || (payload.ver ?? 0) !== user.tokenVersion) {
    return next(new HttpError(401, 'Session expired, please log in again'));
  }
  req.userId = payload.sub;
  req.isDemo = isDemoEmail(user.email);
  req.token = payload;
  // "Last active" for the session list, written at most every five minutes and never awaited.
  prisma.userSession.updateMany({
    where: { id: payload.jti, lastSeenAt: { lt: new Date(Date.now() - 5 * 60 * 1000) } }, data: { lastSeenAt: new Date() },
  }).catch(() => {});
  next();
}

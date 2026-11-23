import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/httpError.js';

export const COOKIE_NAME = 'ns_token';
const ALGORITHM = 'HS256';

export function signToken(userId, tokenVersion = 0) {
  return jwt.sign({ sub: userId, ver: tokenVersion }, config.jwtSecret, {
    algorithm: ALGORITHM, expiresIn: config.jwtExpiresIn, jwtid: crypto.randomUUID(),
  });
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
    prisma.user.findUnique({ where: { id: payload.sub }, select: { tokenVersion: true } }),
  ]);
  if (revoked || !user || (payload.ver ?? 0) !== user.tokenVersion) {
    return next(new HttpError(401, 'Session expired, please log in again'));
  }
  req.userId = payload.sub;
  req.token = payload;
  next();
}

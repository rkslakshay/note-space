import crypto from 'node:crypto';
import { config } from '../config.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/httpError.js';
import { mail } from '../lib/mail.js';

// Keys derived from JWT_SECRET, one per use, so a value computed for one purpose is useless for another.
const derive = (label) => crypto.createHmac('sha256', config.jwtSecret).update(label).digest();
const OTP_KEY = derive('notespace-otp');
const RECOVERY_KEY = derive('notespace-recovery-codes');

export const CODE_TTL_MS = 10 * 60 * 1000;
export const RESEND_AFTER_MS = 60 * 1000;
export const MAX_ATTEMPTS = 5;
export const MAX_SENDS = 5;

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
// Does `secret` match a stored secretHash? (Constant-time.)
export const secretMatches = (secret, hash) => sameHex(sha256(secret || ''), hash);
const sameHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// The challenge id is part of the hash, so the same code in another challenge hashes differently.
const hashCode = (challengeId, code) => crypto.createHmac('sha256', OTP_KEY).update(`${challengeId}:${code}`).digest('hex');
const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

export const userAgentOf = (req) => String(req?.get?.('user-agent') || '').slice(0, 200);

export function maskEmail(email) {
  const [local, domain] = email.split('@');
  return `${local.slice(0, Math.min(2, local.length))}${'•'.repeat(Math.max(1, Math.min(6, local.length - 2)))}@${domain}`;
}

async function deliver(to, message) {
  try {
    await mail.send({ to, ...message });
    return true;
  } catch (err) {
    console.error(`Email delivery failed (${message.tag}): ${err.message}`);
    return false;
  }
}

const timing = (c) => ({
  expiresAt: c.expiresAt,
  resendAvailableAt: new Date(new Date(c.lastSentAt).getTime() + RESEND_AFTER_MS),
});

/**
 * Starts a challenge and emails its code. Any open challenge of the same purpose is closed first, so
 * only the newest code works. `secret` (login only) binds the challenge to one browser.
 */
export async function issueChallenge({ userId, purpose, email, secret = null, message }) {
  await prisma.authChallenge.updateMany({ where: { userId, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
  const id = crypto.randomUUID();
  const code = newCode();
  const challenge = await prisma.authChallenge.create({
    data: { id, userId, purpose, email, codeHash: hashCode(id, code), secretHash: secret ? sha256(secret) : null, expiresAt: new Date(Date.now() + CODE_TTL_MS) },
  });
  const sent = await deliver(email, message(code));
  return { challenge, sent, ...timing(challenge) };
}

// A new code for an open challenge: at most one a minute and MAX_SENDS in all, enforced in one
// statement so parallel requests can't send twice.
export async function resendChallenge(challenge, message) {
  const code = newCode();
  const rows = await prisma.$queryRaw`
    UPDATE "AuthChallenge"
    SET "codeHash" = ${hashCode(challenge.id, code)}, "sends" = "sends" + 1, "lastSentAt" = (now() AT TIME ZONE 'UTC'),
        "expiresAt" = (now() AT TIME ZONE 'UTC') + interval '10 minutes'
    WHERE "id" = ${challenge.id} AND "consumedAt" IS NULL AND "sends" < ${MAX_SENDS}
      AND "lastSentAt" <= (now() AT TIME ZONE 'UTC') - interval '60 seconds'
    RETURNING "expiresAt", "lastSentAt", "sends"`;
  if (!rows.length) {
    const tooMany = challenge.sends >= MAX_SENDS;
    throw new HttpError(429, tooMany ? 'Too many codes sent. Please start again.' : 'Please wait a minute before asking for another code.',
      [{ field: 'code', reason: tooMany ? 'sends' : 'cooldown', resendAvailableAt: timing(challenge).resendAvailableAt }]);
  }
  const sent = await deliver(challenge.email, message(code));
  return { sent, ...timing(rows[0]) };
}

export const openChallenge = (userId, purpose) => prisma.authChallenge.findFirst({
  where: { userId, purpose, consumedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' },
});

const codeError = (status, message, reason, extra = {}) => new HttpError(status, message, [{ field: 'code', message, reason, ...extra }]);

/**
 * Checks a code (or, for login with a recovery code, only the binding). Every check first counts an
 * attempt in one atomic update that also requires the challenge to be open, unexpired and under the
 * attempt limit, so neither parallel guesses nor retries after expiry get extra tries.
 */
export async function checkChallenge({ id, purpose, userId, code, secret }) {
  const rows = await prisma.$queryRaw`
    UPDATE "AuthChallenge" SET "attempts" = "attempts" + 1
    WHERE "id" = ${id} AND "purpose" = ${purpose} AND "consumedAt" IS NULL AND "expiresAt" > (now() AT TIME ZONE 'UTC') AND "attempts" < ${MAX_ATTEMPTS}
    RETURNING "id", "userId", "email", "codeHash", "secretHash", "attempts"`;
  const c = rows[0];
  if (!c || (userId && c.userId !== userId)) {
    const found = await prisma.authChallenge.findUnique({ where: { id } });
    if (!found || found.purpose !== purpose || (userId && found.userId !== userId)) throw codeError(400, 'There is no code waiting. Ask for a new one.', 'missing');
    if (found.consumedAt) throw codeError(400, 'This code has already been used. Ask for a new one.', 'used');
    if (found.expiresAt <= new Date()) throw codeError(400, 'This code has expired. Ask for a new one.', 'expired');
    throw codeError(429, 'Too many incorrect codes. Ask for a new one.', 'locked');
  }
  if (c.secretHash && !sameHex(sha256(secret || ''), c.secretHash)) throw codeError(400, 'This sign-in attempt has expired. Please log in again.', 'restart');
  if (code !== undefined && !sameHex(hashCode(c.id, String(code)), c.codeHash)) {
    const left = MAX_ATTEMPTS - c.attempts;
    throw codeError(400, left > 0 ? `That code isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code isn’t right, and no tries are left. Ask for a new one.', left > 0 ? 'incorrect' : 'locked', { attemptsLeft: left });
  }
  return c;
}

// Marks a challenge used. Only one caller can win, so a code can never be used twice.
export async function consumeChallenge(id) {
  const rows = await prisma.$queryRaw`
    UPDATE "AuthChallenge" SET "consumedAt" = (now() AT TIME ZONE 'UTC') WHERE "id" = ${id} AND "consumedAt" IS NULL RETURNING "id"`;
  if (!rows.length) throw codeError(400, 'This code has already been used. Ask for a new one.', 'used');
}

// --- Recovery codes: 10 codes of 10 characters (about 50 bits each), shown once, stored as HMACs. ---

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I; 256 is a multiple of 32, so no bias
const normalizeRecovery = (code) => String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashRecovery = (userId, code) => crypto.createHmac('sha256', RECOVERY_KEY).update(`${userId}:${normalizeRecovery(code)}`).digest('hex');

function newRecoveryCode() {
  const chars = [...crypto.randomBytes(10)].map((b) => ALPHABET[b % 32]).join('');
  return `${chars.slice(0, 5)}-${chars.slice(5)}`;
}

// Replaces all of a user's recovery codes; the old ones stop working. Use inside a transaction.
export async function replaceRecoveryCodes(tx, userId) {
  const codes = Array.from({ length: 10 }, newRecoveryCode);
  await tx.recoveryCode.deleteMany({ where: { userId } });
  await tx.recoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: hashRecovery(userId, c) })) });
  return codes;
}

export async function useRecoveryCode(userId, code) {
  if (normalizeRecovery(code).length !== 10) return false;
  const rows = await prisma.$queryRaw`
    UPDATE "RecoveryCode" SET "usedAt" = (now() AT TIME ZONE 'UTC')
    WHERE "userId" = ${userId} AND "codeHash" = ${hashRecovery(userId, code)} AND "usedAt" IS NULL RETURNING "id"`;
  return rows.length > 0;
}

// --- Security history ---

export async function recordEvent(userId, type, req) {
  try {
    await prisma.securityEvent.create({ data: { userId, type, userAgent: userAgentOf(req) } });
  } catch (err) {
    console.error(`Security event "${type}" not recorded: ${err.message}`);
  }
}

import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

// Short-lived tokens for uploads, signed with a key derived from JWT_SECRET but different from the
// session key, so an upload token can never pass as a login token or the other way round. The
// audience separates the two upload steps (permission to store a file vs. permission to record it).
const secret = crypto.createHmac('sha256', config.jwtSecret).update('notespace-upload-tokens').digest();

export const signUploadToken = (payload, audience, expiresIn) =>
  jwt.sign(payload, secret, { algorithm: 'HS256', audience, expiresIn });

export function verifyUploadToken(token, audience) {
  try {
    return jwt.verify(token, secret, { algorithms: ['HS256'], audience });
  } catch {
    return null;
  }
}

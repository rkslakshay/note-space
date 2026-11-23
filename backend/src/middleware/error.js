import multer from 'multer';
import { Prisma } from '@prisma/client';
import { HttpError } from '../lib/httpError.js';

export function notFoundHandler(_req, _res, next) {
  next(new HttpError(404, 'Route not found'));
}

// Can't reach the server, timed out, connection closed, connection pool exhausted.
const DB_UNAVAILABLE = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  let status = err.status || 500;
  let message = err.message || 'Something went wrong';

  if (err instanceof Prisma.PrismaClientInitializationError || DB_UNAVAILABLE.has(err.code)) {
    // Database down or unreachable: temporary, and clients may retry. Details stay in the log.
    status = 503; message = 'The service is temporarily unavailable, please try again';
    console.error(`Database unavailable${err.code ? ` (${err.code})` : ''}: ${err.message}`);
  } else if (err instanceof multer.MulterError) {
    status = 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (max 10 MB)' : err.message;
  } else if (Array.isArray(err.storageErrors)) {
    // Parser errors from busboy (malformed multipart body) are passed on by multer.
    status = 400; message = 'Malformed upload';
  } else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      status = 409;
      message = String(err.meta?.target ?? '').includes('email') ? 'An account with this email already exists' : 'That name is already in use';
    }
    else if (err.code === 'P2034') { status = 409; message = 'The request conflicted with another change, please retry'; }
    else if (err.code === 'P2025') { status = 404; message = 'Resource not found'; }
    // Transaction couldn't start or timed out (e.g. waiting on a locked note): nothing was written.
    else if (err.code === 'P2028') { status = 503; message = 'The server is busy, please try again'; }
    else {
      status = 500; message = 'Internal server error';
      console.error(`Unmapped database error ${err.code}:`, err.message);
    }
  } else if (err.type === 'entity.parse.failed') {
    status = 400; message = 'Malformed JSON body';
  } else if (err.type === 'entity.too.large') {
    status = 413; message = 'Request body is too large';
  } else if (!(err instanceof HttpError) && (status >= 500 || !err.expose)) {
    // Never leak internal error messages; only HttpErrors and http-errors marked `expose` are shown.
    status = status >= 400 && status < 500 ? status : 500;
    if (status === 500) console.error(err);
    message = status === 500 ? 'Internal server error' : 'Bad request';
  }

  res.status(status).json({ error: message, ...(err.details ? { details: err.details } : {}) });
}

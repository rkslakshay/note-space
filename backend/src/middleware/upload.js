import multer from 'multer';
import { config } from '../config.js';
import { HttpError } from '../lib/httpError.js';

export const ALLOWED_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5, fieldSize: 1024, parts: 6 },
  defParamCharset: 'utf8', // decode non-ASCII file names correctly
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_TYPES[file.mimetype]) {
      return cb(new HttpError(400, 'Only PNG, JPEG, GIF, WebP images and PDF files are allowed'));
    }
    cb(null, true);
  },
});

// Check the file's real signature so a renamed file can't pass as an image/PDF.
export function matchesSignature(buffer, mimetype) {
  const hex = buffer.subarray(0, 12).toString('hex');
  const ascii = buffer.subarray(0, 12).toString('latin1');
  switch (mimetype) {
    case 'image/png': return hex.startsWith('89504e470d0a1a0a');
    case 'image/jpeg': return hex.startsWith('ffd8ff');
    case 'image/gif': return ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a');
    case 'image/webp': return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
    case 'application/pdf': return ascii.startsWith('%PDF-');
    default: return false;
  }
}

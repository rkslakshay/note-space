// Creates the private Supabase Storage bucket for attachments, or brings an existing one to the
// settings NoteSpace needs: private (no public URLs), 10 MB per file, only PNG/JPEG/GIF/WebP/PDF.
// Safe to re-run; it never deletes anything.
//   STORAGE_DRIVER=supabase SUPABASE_URL=... SUPABASE_SECRET_KEY=... node scripts/storage-setup.mjs
import 'dotenv/config';
import { cloudStorageFromEnv } from './pg.mjs';
import { CONTENT_TYPES } from '../src/storage/keys.js';

try {
  const cloud = await cloudStorageFromEnv();
  if (!cloud) throw new Error('Set STORAGE_DRIVER=supabase (with SUPABASE_URL and SUPABASE_SECRET_KEY) to use this script.');
  const result = await cloud.ensureBucket({ maxBytes: 10 * 1024 * 1024, mimeTypes: Object.values(CONTENT_TYPES) });
  console.log(`Bucket "${process.env.SUPABASE_BUCKET || 'attachments'}" ${result}: private, 10 MB per file, images and PDFs only.`);
} catch (err) {
  console.error(`Storage setup failed: ${err.message}`);
  process.exit(1);
}

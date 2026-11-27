import { config } from '../config.js';
import { createLocalStorage } from './localStorage.js';
import { createSupabaseStorage } from './supabaseStorage.js';

export { isStorageKey, newStorageKey } from './keys.js';

// STORAGE_DRIVER chooses where attachment files live. Controllers only use this interface:
// put, createUpload, inspect, open, sendFile, remove, list.
export const storage = config.storage.driver === 'supabase'
  ? createSupabaseStorage(config.storage)
  : createLocalStorage({ uploadDir: config.uploadDir, maxBytes: config.maxUploadBytes });

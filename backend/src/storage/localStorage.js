import fsp from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../lib/httpError.js';
import { signUploadToken, verifyUploadToken } from '../lib/uploadTokens.js';
import { assertKey, isStorageKey } from './keys.js';

const HEAD_BYTES = 16;

/**
 * Attachments on the server's own disk: development, and single-server deployments with a persistent
 * disk. Browser uploads go to this server's PUT /api/storage/local/:token route, which plays the part
 * of a storage service's signed upload URL, so the browser uses the same upload flow everywhere.
 */
export function createLocalStorage({ uploadDir, maxBytes }) {
  const fileOf = (key) => path.join(uploadDir, ...assertKey(key).split('/'));

  return {
    kind: 'local',

    async put(key, buffer) {
      const file = fileOf(key);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, buffer, { flag: 'wx' }); // keys are new: never overwrite
    },

    // A URL on this server that accepts exactly one upload to `key` for 30 minutes.
    async createUpload(key, contentType) {
      const token = signUploadToken({ key: assertKey(key), type: contentType }, 'ns-local-put', '30m');
      return { url: `/api/storage/local/${token}`, method: 'PUT', headers: { 'content-type': contentType } };
    },

    // PUT /api/storage/local/:token: the receiving end of createUpload(), with the raw file as the body.
    async receiveUpload(req, res) {
      const upload = verifyUploadToken(req.params.token, 'ns-local-put');
      if (!upload || !isStorageKey(upload.key)) throw new HttpError(403, 'Upload link is invalid or has expired');
      if (req.get('content-type') !== upload.type) throw new HttpError(400, 'Content-Type does not match the upload');
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'No file uploaded');
      if (req.body.length > maxBytes) throw new HttpError(413, 'File is too large (max 10 MB)');
      try {
        await this.put(upload.key, req.body);
      } catch (err) {
        if (err.code === 'EEXIST') throw new HttpError(409, 'This upload link has already been used');
        throw err;
      }
      res.json({ Key: upload.key });
    },

    // Size and first bytes (for the file signature check), or null if there is no such object.
    async inspect(key) {
      let handle;
      try {
        handle = await fsp.open(fileOf(key));
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
      try {
        const { size } = await handle.stat();
        const head = Buffer.alloc(Math.min(HEAD_BYTES, size));
        await handle.read(head, 0, head.length, 0);
        return { size, head };
      } finally {
        await handle.close();
      }
    },

    // A readable stream of the object, or null if there is none.
    async open(key) {
      try {
        const handle = await fsp.open(fileOf(key));
        return handle.createReadStream();
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
    },

    // Sends the file itself. Revalidated on every use, so access is re-checked for the current session.
    async sendFile(res, key, { name, type, download }) {
      res.setHeader('Content-Type', type);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-cache');
      res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`);
      await new Promise((resolve) => {
        res.sendFile(fileOf(key), (err) => {
          if (err && !res.headersSent) res.status(404).json({ error: 'File missing' });
          resolve();
        });
      });
    },

    // Returns the keys that could not be removed (already missing counts as removed).
    async remove(keys) {
      const failed = [];
      await Promise.all(keys.map(async (key) => {
        try {
          await fsp.unlink(fileOf(key));
        } catch (err) {
          if (err.code !== 'ENOENT') failed.push(key);
        }
      }));
      return failed;
    },

    // Every stored object; files that aren't NoteSpace objects (e.g. .gitkeep) are skipped.
    async *list() {
      const entries = await fsp.readdir(uploadDir, { recursive: true, withFileTypes: true }).catch((err) => {
        if (err.code === 'ENOENT') return [];
        throw err;
      });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const full = path.join(entry.parentPath ?? entry.path, entry.name);
        const key = path.relative(uploadDir, full).split(path.sep).join('/');
        if (!isStorageKey(key)) continue;
        const { size, mtime } = await fsp.stat(full);
        yield { key, size, modifiedAt: mtime };
      }
    },
  };
}

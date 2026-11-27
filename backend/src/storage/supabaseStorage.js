import { Readable } from 'node:stream';
import { HttpError } from '../lib/httpError.js';
import { assertKey, isStorageKey } from './keys.js';

const HEAD_BYTES = 16;
const PAGE = 1000;

// Storage is a separate service: if it fails, say so (503) without passing its details to clients.
function unavailable(what, detail) {
  console.error(`File storage ${what} failed: ${detail}`);
  return new HttpError(503, 'File storage is temporarily unavailable, please try again');
}

/**
 * Attachments in a private Supabase Storage bucket, through its REST API (plain fetch, no SDK).
 * Only the server holds the secret key. Browsers upload with a signed upload URL issued for one
 * server-generated key, and download through short-lived signed URLs after the API has checked that
 * the attachment belongs to them. Nothing in the bucket is ever public.
 */
export function createSupabaseStorage({ url, secretKey, publishableKey, bucket, signedUrlSeconds = 600 }) {
  const base = `${url}/storage/v1`;
  // New secret keys (sb_secret_...) go in `apikey`; legacy service_role JWTs also need Authorization.
  const auth = { apikey: secretKey, ...(secretKey.startsWith('eyJ') ? { authorization: `Bearer ${secretKey}` } : {}) };
  const objectUrl = (key) => `${base}/object/${bucket}/${assertKey(key)}`;

  async function call(what, target, { method = 'GET', headers = {}, json, body } = {}) {
    let res;
    try {
      res = await fetch(target, {
        method,
        headers: { ...auth, ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
        body: json !== undefined ? JSON.stringify(json) : body,
      });
    } catch (err) {
      throw unavailable(what, err.message);
    }
    return res;
  }

  // Storage reports a missing object as 404, or as 400 with statusCode "404" in the body.
  async function isMissing(res) {
    if (res.status === 404) return true;
    if (res.status !== 400) return false;
    const data = await res.clone().json().catch(() => ({}));
    return String(data.statusCode) === '404' || /not.?found/i.test(`${data.error} ${data.message}`);
  }

  async function failed(what, res) {
    const text = await res.text().catch(() => '');
    return unavailable(what, `HTTP ${res.status} ${text.slice(0, 200)}`);
  }

  return {
    kind: 'supabase',
    publicOrigin: new URL(url).origin,

    async put(key, buffer, contentType) {
      const res = await call('upload', objectUrl(key), {
        method: 'POST',
        headers: { 'content-type': contentType, 'x-upsert': 'false', 'cache-control': 'max-age=300' },
        body: buffer,
      });
      if (!res.ok) throw await failed('upload', res);
    },

    // A signed URL that accepts exactly one upload to `key` (valid for 2 hours, per Supabase).
    // The publishable key is public by design; it identifies the project to Supabase's gateway.
    async createUpload(key, contentType) {
      const res = await call('signed upload', `${base}/object/upload/sign/${bucket}/${assertKey(key)}`, { method: 'POST', json: {} });
      if (!res.ok) throw await failed('signed upload', res);
      const data = await res.json();
      if (!data.url?.includes('token=')) throw unavailable('signed upload', 'no token in response');
      return {
        url: `${base}${data.url}`,
        method: 'PUT',
        headers: {
          'content-type': contentType, 'x-upsert': 'false', 'cache-control': 'max-age=300',
          ...(publishableKey ? { apikey: publishableKey } : {}),
        },
      };
    },

    // Size and first bytes of the object, or null if it doesn't exist. Asks for 16 bytes only.
    async inspect(key) {
      const res = await call('inspect', objectUrl(key), { headers: { range: `bytes=0-${HEAD_BYTES - 1}` } });
      if (await isMissing(res)) return null;
      if (!res.ok) throw await failed('inspect', res);
      const total = res.headers.get('content-range')?.match(/\/(\d+)$/)?.[1];
      const size = Number(total ?? res.headers.get('content-length'));
      const chunks = [];
      let read = 0;
      const reader = res.body.getReader();
      while (read < HEAD_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        read += value.length;
      }
      await reader.cancel().catch(() => {});
      if (!Number.isFinite(size)) throw unavailable('inspect', 'no object size');
      return { size, head: Buffer.concat(chunks).subarray(0, HEAD_BYTES) };
    },

    async open(key) {
      const res = await call('download', objectUrl(key));
      if (await isMissing(res)) return null;
      if (!res.ok) throw await failed('download', res);
      return Readable.fromWeb(res.body);
    },

    /**
     * Redirects to a signed URL valid for a few minutes. The redirect may be reused by the browser for
     * up to five minutes, so images in a note aren't downloaded again on every render (storage egress is
     * the scarce free-tier resource). Deleting the attachment deletes the object, which ends access.
     */
    async sendFile(res, key, { name, download }) {
      const sign = await call('signed download', `${base}/object/sign/${bucket}/${assertKey(key)}`, {
        method: 'POST', json: { expiresIn: signedUrlSeconds },
      });
      if (await isMissing(sign)) {
        res.status(404).json({ error: 'File missing' });
        return;
      }
      if (!sign.ok) throw await failed('signed download', sign);
      const { signedURL } = await sign.json();
      const target = `${base}${signedURL}${download ? `&download=${encodeURIComponent(name)}` : ''}`;
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.redirect(302, target);
    },

    async remove(keys) {
      const failedKeys = [];
      for (let i = 0; i < keys.length; i += 100) {
        const batch = keys.slice(i, i + 100).map(assertKey);
        const res = await call('delete', `${base}/object/${bucket}`, { method: 'DELETE', json: { prefixes: batch } }).catch(() => null);
        if (!res?.ok) failedKeys.push(...batch);
      }
      return failedKeys;
    },

    // Every object: the bucket's top level holds user folders (and any older flat keys).
    async *list() {
      const page = async (prefix, offset) => {
        const res = await call('list', `${base}/object/list/${bucket}`, {
          method: 'POST', json: { prefix, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } },
        });
        if (!res.ok) throw await failed('list', res);
        return res.json();
      };
      const toObject = (prefix, item) => ({
        key: prefix ? `${prefix}/${item.name}` : item.name,
        size: item.metadata?.size ?? 0,
        modifiedAt: new Date(item.updated_at || item.created_at),
      });
      for (let offset = 0; ; offset += PAGE) {
        const items = await page('', offset);
        for (const item of items) {
          if (item.id === null) {
            for (let inner = 0; ; inner += PAGE) {
              const files = await page(item.name, inner);
              for (const file of files) {
                const object = toObject(item.name, file);
                if (file.id !== null && isStorageKey(object.key)) yield object;
              }
              if (files.length < PAGE) break;
            }
          } else if (isStorageKey(item.name)) {
            yield toObject('', item);
          }
        }
        if (items.length < PAGE) break;
      }
    },

    // Creates the bucket, or brings an existing one to the required settings: private, 10 MB, and
    // only the file types NoteSpace accepts. Used by scripts/storage-setup.mjs.
    async ensureBucket({ maxBytes, mimeTypes }) {
      const settings = { public: false, file_size_limit: maxBytes, allowed_mime_types: mimeTypes };
      const existing = await call('bucket lookup', `${base}/bucket/${bucket}`);
      if (existing.status === 401 || existing.status === 403) {
        throw new Error('Supabase rejected the key: check SUPABASE_SECRET_KEY (a secret or service_role key, not the publishable key).');
      }
      if (existing.ok) {
        const res = await call('bucket update', `${base}/bucket/${bucket}`, { method: 'PUT', json: { id: bucket, name: bucket, ...settings } });
        if (!res.ok) throw await failed('bucket update', res);
        return 'updated';
      }
      const res = await call('bucket create', `${base}/bucket`, { method: 'POST', json: { id: bucket, name: bucket, ...settings } });
      if (!res.ok) throw await failed('bucket create', res);
      return 'created';
    },
  };
}

// A stand-in for Supabase Storage's REST API, for tests only. It implements the endpoints NoteSpace
// uses, as documented by Supabase and its storage-js client: upload, signed upload URLs, authenticated
// download (with Range), signed download URLs, delete, list and bucket management. It enforces the
// secret key, private access, one-time upload tokens, URL expiry and the bucket's size/type limits.
// It is not Supabase: it shows NoteSpace speaks the documented contract, not that Supabase behaves so.
//
// Test controls: POST /__control {fail?, clockOffsetMs?, age?: {key, ms}} and GET /__objects.
import crypto from 'node:crypto';
import http from 'node:http';

export function startFakeStorage({ port, secretKey, publishableKey, bucket = 'attachments' }) {
  const buckets = new Map(); // id -> { public, file_size_limit, allowed_mime_types }
  const objects = new Map(); // `${bucket}/${key}` -> { data, type, created, updated }
  const tokens = new Map(); // token -> { kind: 'upload'|'download', bucket, key, expires, used }
  const state = { fail: null, clockOffsetMs: 0, requests: [] };
  const now = () => Date.now() + state.clockOffsetMs;

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  const error = (res, status, message) => send(res, status === 404 ? 400 : status, { statusCode: String(status), error: status === 404 ? 'not_found' : 'Error', message });
  const readBody = (req) => new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
  const authorized = (req) => req.headers.apikey === secretKey;
  const limitsOk = (res, b, data, type) => {
    const settings = buckets.get(b);
    if (settings?.file_size_limit && data.length > settings.file_size_limit) { error(res, 413, 'The object exceeded the maximum allowed size'); return false; }
    if (settings?.allowed_mime_types && !settings.allowed_mime_types.includes(type)) { error(res, 415, `mime type ${type} is not supported`); return false; }
    return true;
  };
  const store = (b, key, data, type) => {
    const t = new Date(now()).toISOString();
    objects.set(`${b}/${key}`, { data, type, created: t, updated: t });
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    const p = decodeURIComponent(url.pathname);
    state.requests.push(`${req.method} ${p}`);
    res.setHeader('access-control-allow-origin', '*');
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); return res.end(); }

    if (p === '/__control') {
      const body = JSON.parse((await readBody(req)).toString() || '{}');
      if ('fail' in body) state.fail = body.fail;
      if ('clockOffsetMs' in body) state.clockOffsetMs = body.clockOffsetMs;
      if (body.age) {
        const o = objects.get(`${bucket}/${body.age.key}`);
        if (o) o.updated = o.created = new Date(now() - body.age.ms).toISOString();
      }
      if (body.put) store(bucket, body.put.key, Buffer.from(body.put.data, 'base64'), body.put.type);
      return send(res, 200, { ok: true });
    }
    if (p === '/__objects') return send(res, 200, { keys: [...objects.keys()].map((k) => k.slice(bucket.length + 1)), requests: state.requests });
    if (state.fail && (state.fail === 'all' || p.includes(state.fail))) return error(res, 500, 'internal failure');

    const m = p.match(/^\/storage\/v1\/(.*)$/);
    if (!m) return error(res, 404, 'Route not found');
    const rest = m[1];
    let r;

    // Buckets (secret key only)
    if ((r = rest.match(/^bucket(?:\/([^/]+))?$/))) {
      if (!authorized(req)) return error(res, 403, 'Invalid key');
      const body = ['POST', 'PUT'].includes(req.method) ? JSON.parse((await readBody(req)).toString() || '{}') : null;
      if (req.method === 'GET' && r[1]) return buckets.has(r[1]) ? send(res, 200, { id: r[1], ...buckets.get(r[1]) }) : error(res, 404, 'Bucket not found');
      if (req.method === 'POST' && !r[1]) { buckets.set(body.id, { public: body.public, file_size_limit: body.file_size_limit, allowed_mime_types: body.allowed_mime_types }); return send(res, 200, { name: body.id }); }
      if (req.method === 'PUT' && r[1]) { buckets.set(r[1], { public: body.public, file_size_limit: body.file_size_limit, allowed_mime_types: body.allowed_mime_types }); return send(res, 200, { message: 'Successfully updated' }); }
    }

    // Signed upload: create (secret key), then a one-time PUT with the token (no secret needed)
    if ((r = rest.match(/^object\/upload\/sign\/([^/]+)\/(.+)$/))) {
      const [, b, key] = r;
      if (req.method === 'POST') {
        if (!authorized(req)) return error(res, 403, 'Invalid key');
        const token = crypto.randomBytes(16).toString('hex');
        tokens.set(token, { kind: 'upload', bucket: b, key, expires: now() + 2 * 3600 * 1000 });
        return send(res, 200, { url: `/object/upload/sign/${b}/${key}?token=${token}` });
      }
      if (req.method === 'PUT') {
        if (publishableKey && req.headers.apikey !== publishableKey) return error(res, 401, 'No API key found in request');
        const t = tokens.get(url.searchParams.get('token'));
        if (!t || t.kind !== 'upload' || t.bucket !== b || t.key !== key || t.expires < now()) return error(res, 400, 'Invalid signature');
        if (t.used || objects.has(`${b}/${key}`)) return error(res, 409, 'The resource already exists');
        const data = await readBody(req);
        const type = req.headers['content-type'];
        if (!limitsOk(res, b, data, type)) return undefined;
        t.used = true;
        store(b, key, data, type);
        return send(res, 200, { Key: `${b}/${key}` });
      }
    }

    // Signed download: create (secret key), then GET with the token
    if ((r = rest.match(/^object\/sign\/([^/]+)\/(.+)$/))) {
      const [, b, key] = r;
      if (req.method === 'POST') {
        if (!authorized(req)) return error(res, 403, 'Invalid key');
        if (!objects.has(`${b}/${key}`)) return error(res, 404, 'Object not found');
        const { expiresIn } = JSON.parse((await readBody(req)).toString());
        const token = crypto.randomBytes(16).toString('hex');
        tokens.set(token, { kind: 'download', bucket: b, key, expires: now() + expiresIn * 1000 });
        return send(res, 200, { signedURL: `/object/sign/${b}/${key}?token=${token}` });
      }
      if (req.method === 'GET') {
        const t = tokens.get(url.searchParams.get('token'));
        if (!t || t.kind !== 'download' || t.key !== key || t.expires < now()) return error(res, 400, 'InvalidJWT: jwt expired');
        const o = objects.get(`${b}/${key}`);
        if (!o) return error(res, 404, 'Object not found');
        const download = url.searchParams.get('download');
        res.writeHead(200, {
          'content-type': o.type, 'content-length': o.data.length, 'x-content-type-options': 'nosniff', 'cache-control': 'max-age=3600',
          ...(download !== null ? { 'content-disposition': `attachment; filename="${download}"` } : {}),
        });
        return res.end(o.data);
      }
    }

    // List (secret key)
    if ((r = rest.match(/^object\/list\/([^/]+)$/)) && req.method === 'POST') {
      if (!authorized(req)) return error(res, 403, 'Invalid key');
      const { prefix = '', limit = 100, offset = 0 } = JSON.parse((await readBody(req)).toString() || '{}');
      const items = new Map();
      for (const [full, o] of objects) {
        if (!full.startsWith(`${r[1]}/`)) continue;
        const key = full.slice(r[1].length + 1);
        if (prefix && !key.startsWith(`${prefix}/`)) continue;
        const rel = prefix ? key.slice(prefix.length + 1) : key;
        const slash = rel.indexOf('/');
        if (slash >= 0) items.set(rel.slice(0, slash), { name: rel.slice(0, slash), id: null, metadata: null, created_at: null, updated_at: null });
        else items.set(rel, { name: rel, id: crypto.createHash('md5').update(key).digest('hex'), created_at: o.created, updated_at: o.updated, metadata: { size: o.data.length, mimetype: o.type } });
      }
      const sorted = [...items.values()].sort((a, b) => a.name.localeCompare(b.name));
      return send(res, 200, sorted.slice(offset, offset + limit));
    }

    // Delete many (secret key)
    if ((r = rest.match(/^object\/([^/]+)$/)) && req.method === 'DELETE') {
      if (!authorized(req)) return error(res, 403, 'Invalid key');
      const { prefixes } = JSON.parse((await readBody(req)).toString());
      const removed = prefixes.filter((k) => objects.delete(`${r[1]}/${k}`));
      return send(res, 200, removed.map((name) => ({ name })));
    }

    // Upload / download one object (secret key)
    if ((r = rest.match(/^object\/([^/]+)\/(.+)$/))) {
      const [, b, key] = r;
      if (!authorized(req)) return error(res, 403, 'Invalid key');
      if (req.method === 'POST') {
        if (objects.has(`${b}/${key}`) && req.headers['x-upsert'] !== 'true') return error(res, 409, 'The resource already exists');
        const data = await readBody(req);
        if (!limitsOk(res, b, data, req.headers['content-type'])) return undefined;
        store(b, key, data, req.headers['content-type']);
        return send(res, 200, { Id: crypto.randomUUID(), Key: `${b}/${key}` });
      }
      if (req.method === 'GET') {
        const o = objects.get(`${b}/${key}`);
        if (!o) return error(res, 404, 'Object not found');
        const range = req.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
        if (range) {
          const start = Number(range[1]);
          const end = Math.min(Number(range[2]), o.data.length - 1);
          res.writeHead(206, { 'content-type': o.type, 'content-range': `bytes ${start}-${end}/${o.data.length}`, 'content-length': end - start + 1 });
          return res.end(o.data.subarray(start, end + 1));
        }
        res.writeHead(200, { 'content-type': o.type, 'content-length': o.data.length });
        return res.end(o.data);
      }
    }
    return error(res, 404, 'Route not found');
  });

  return new Promise((resolve) => server.listen(port, () => resolve({
    server,
    objects,
    keys: () => [...objects.keys()].map((k) => k.slice(bucket.length + 1)),
    control: (body) => fetch(`http://localhost:${port}/__control`, { method: 'POST', body: JSON.stringify(body) }),
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  })));
}

// Run standalone: node tests/helpers/fakeSupabaseStorage.mjs <port> <secretKey> [publishableKey]
if (process.argv[1]?.endsWith('fakeSupabaseStorage.mjs')) {
  const [, , port, secretKey, publishableKey] = process.argv;
  const fake = await startFakeStorage({ port: Number(port), secretKey, publishableKey });
  // A bucket like the one scripts/storage-setup.mjs creates.
  await fetch(`http://localhost:${port}/storage/v1/bucket`, {
    method: 'POST', headers: { apikey: secretKey, 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'attachments', name: 'attachments', public: false, file_size_limit: 10 * 1024 * 1024, allowed_mime_types: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'] }),
  });
  console.log(`fake storage on ${port}`, !!fake);
}

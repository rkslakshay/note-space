// Serves frontend/dist the way vercel.json tells Vercel to: the same response headers (CSP included),
// static files first, /api proxied to the API, every other path rewritten to index.html. For checking
// the production build under the production CSP on your own machine. No dependencies.
//
//   npm run build && node scripts/serve-dist.mjs            (http://localhost:4173, API at 127.0.0.1:4000)
//   PORT=4174 API_TARGET=http://127.0.0.1:4000 node scripts/serve-dist.mjs
//   EXTRA_CSP="require-trusted-types-for 'script'" node scripts/serve-dist.mjs
//     adds a second, enforced policy (browsers apply every policy), e.g. to try Trusted Types.
//   PROXY_ORIGIN=http://localhost:5173 node scripts/serve-dist.mjs
//     sends this Origin to the API instead of the browser's, so a local API whose CLIENT_ORIGIN is the
//     Vite dev server accepts writes (its CSRF check compares the two). Testing only.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const vercel = JSON.parse(fs.readFileSync(path.join(root, '..', 'vercel.json'), 'utf8'));
const port = Number(process.env.PORT || 4173);
const api = new URL(process.env.API_TARGET || 'http://127.0.0.1:4000');

// Vercel "source" patterns used in vercel.json: "/(.*)", "/assets/(.*)", "/index.html".
// "(.*)" is the only wildcard used; everything else is matched literally.
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const toRegExp = (source) => new RegExp(`^${source.split('(.*)').map(escapeRegExp).join('(.*)')}$`);
const headerRules = vercel.headers.map((h) => ({ re: toRegExp(h.source), headers: h.headers }));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.ico': 'image/x-icon' };

function applyHeaders(res, pathname) {
  for (const rule of headerRules) if (rule.re.test(pathname)) for (const { key, value } of rule.headers) res.setHeader(key, value);
  if (process.env.EXTRA_CSP) res.appendHeader('Content-Security-Policy', process.env.EXTRA_CSP);
}

function proxy(req, res) {
  const upstream = http.request({ host: api.hostname, port: api.port, path: req.url, method: req.method, headers: { ...req.headers, host: api.host, ...(process.env.PROXY_ORIGIN && req.headers.origin ? { origin: process.env.PROXY_ORIGIN } : {}) } }, (up) => {
    res.writeHead(up.statusCode, up.headers);
    up.pipe(res);
  });
  upstream.on('error', () => { res.writeHead(502, { 'content-type': 'application/json' }); res.end('{"error":"API unreachable"}'); });
  req.pipe(upstream);
}

http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://local');
  if (pathname === '/api' || pathname.startsWith('/api/')) return proxy(req, res);
  const file = path.join(dist, decodeURIComponent(pathname));
  const isFile = file.startsWith(dist + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile();
  const target = isFile ? file : path.join(dist, 'index.html');
  applyHeaders(res, isFile ? pathname : '/index.html');
  res.setHeader('Content-Type', TYPES[path.extname(target)] || 'application/octet-stream');
  fs.createReadStream(target).pipe(res);
}).listen(port, () => console.log(`dist on http://localhost:${port} (vercel.json headers, /api -> ${api.origin})`));

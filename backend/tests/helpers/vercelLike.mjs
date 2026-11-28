// Serves api/index.js the way Vercel's Node.js runtime does: it imports the module and calls its
// default export for each request. The app module itself must not listen. For tests only.
//   VERCEL=1 ... node tests/helpers/vercelLike.mjs <port>
// Like Vercel, it offers a request context with waitUntil() (what @vercel/functions' waitUntil calls),
// and notes each registration in its log so tests can see work was kept alive past the response.
import http from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';

const context = new AsyncLocalStorage();
globalThis[Symbol.for('@vercel/request-context')] = { get: () => context.getStore() };

const { default: handler } = await import('../../../api/index.js');
const port = Number(process.argv[2]);
http.createServer((req, res) => {
  const store = { waitUntil: (promise) => { console.log('[vercel-like] waitUntil registered'); Promise.resolve(promise).catch(() => {}); } };
  context.run(store, () => handler(req, res));
}).listen(port, () => console.log(`vercel-like handler on ${port}`));

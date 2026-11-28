// Serves api/index.js the way Vercel's Node.js runtime does: it imports the module and calls its
// default export for each request. The app module itself must not listen. For tests only.
//   VERCEL=1 ... node tests/helpers/vercelLike.mjs <port>
// Like Vercel, it offers a request context with waitUntil() (what @vercel/functions' waitUntil calls:
// globalThis[Symbol.for('@vercel/request-context')].get().waitUntil), and notes each registration in
// its log so tests can see work was kept alive past the response.
//
// VERCEL_LIKE_MODE simulates the end of a function invocation, the strictest case: once the first
// non-health response has been sent, the process exits, waiting only for what the runtime would wait for.
//   freeze             waitUntil promises are awaited, then the process exits (Vercel's documented behaviour)
//   freeze-no-context  no request context at all, then exit as soon as the response is sent
//   freeze-ignore      waitUntil exists but keeps nothing alive (a control: shows lost work is detected)
import http from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';

const mode = process.env.VERCEL_LIKE_MODE || '';
const context = new AsyncLocalStorage();
if (mode !== 'freeze-no-context') globalThis[Symbol.for('@vercel/request-context')] = { get: () => context.getStore() };

const { default: handler } = await import('../../../api/index.js');
const port = Number(process.argv[2]);
http.createServer((req, res) => {
  const pending = [];
  const store = {
    waitUntil: (promise) => {
      console.log('[vercel-like] waitUntil registered');
      if (mode !== 'freeze-ignore') pending.push(Promise.resolve(promise).catch(() => {}));
    },
  };
  if (mode.startsWith('freeze') && !req.url.startsWith('/api/health')) {
    res.on('finish', async () => {
      await Promise.all(pending);
      console.log(`[vercel-like] invocation ended (${pending.length} waitUntil)`);
      process.exit(0);
    });
  }
  context.run(store, () => handler(req, res));
}).listen(port, () => console.log(`vercel-like handler on ${port}`));

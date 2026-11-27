// Serves api/index.js the way Vercel's Node.js runtime does: it imports the module and calls its
// default export for each request. The app module itself must not listen. For tests only.
//   VERCEL=1 ... node tests/helpers/vercelLike.mjs <port>
import http from 'node:http';

const { default: handler } = await import('../../../api/index.js');
const port = Number(process.argv[2]);
http.createServer((req, res) => handler(req, res)).listen(port, () => console.log(`vercel-like handler on ${port}`));

// Vercel serverless entry point. It is the same Express app as the standalone server
// (backend/src/index.js) minus app.listen(): Vercel calls the app once per request, so every route,
// middleware and security check is shared between the two. vercel.json routes /api/* here.
import { app } from '../backend/src/app.js';

export default app;

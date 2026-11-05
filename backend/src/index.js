import fs from 'node:fs/promises';
import { config } from './config.js';
import { app } from './app.js';
import { prisma } from './lib/prisma.js';
import { purgeExpiredRevocations } from './controllers/authController.js';

try {
  await prisma.$connect();
} catch (err) {
  console.error('Could not connect to PostgreSQL. Check DATABASE_URL in backend/.env.\n', err.message);
  process.exit(1);
}

const purge = () => purgeExpiredRevocations().catch((err) => console.error('Revocation cleanup failed:', err.message));
purge();
setInterval(purge, 6 * 60 * 60 * 1000).unref();

await fs.mkdir(config.uploadDir, { recursive: true });

const server = app.listen(config.port, () => {
  console.log(`NoteSpace ${config.isProd ? 'production' : 'development'} server on port ${config.port} (app origin ${config.clientOrigin})`);
});

// Graceful shutdown for process managers (systemd, Docker, PM2): finish in-flight requests first.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}

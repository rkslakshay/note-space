import fs from 'node:fs/promises';
import { config } from './config.js';
import { app } from './app.js';
import { prisma } from './lib/prisma.js';
import { purgeExpiredRevocations } from './controllers/authController.js';
import { limitStore } from './lib/limitStore.js';
import { resetDemoAccounts } from './services/demoReset.js';

try {
  await prisma.$connect();
} catch (err) {
  console.error('Could not connect to PostgreSQL. Check DATABASE_URL in backend/.env.\n', err.message);
  process.exit(1);
}

// A long-running server tidies up on a timer; on Vercel the daily cron job (/api/cron/maintenance) does it.
const purge = () => Promise.all([purgeExpiredRevocations(), limitStore.purge()])
  .catch((err) => console.error('Cleanup failed:', err.message));
purge();
setInterval(purge, 6 * 60 * 60 * 1000).unref();
// Shared demo accounts (when switched on) are reset once a day, as the Vercel cron does.
if (config.demoAccounts) {
  setInterval(() => resetDemoAccounts().catch((err) => console.error('Demo reset failed:', err.message)), 24 * 60 * 60 * 1000).unref();
}

if (config.storage.driver === 'local') await fs.mkdir(config.uploadDir, { recursive: true });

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

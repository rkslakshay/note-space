import { prisma } from '../lib/prisma.js';
import { limitStore } from '../lib/limitStore.js';
import { storage } from '../storage/index.js';
import { purgeExpiredRevocations } from '../controllers/authController.js';
import { config } from '../config.js';
import { resetDemoAccounts } from './demoReset.js';

/**
 * Stored objects that no attachment refers to and that are older than `minAgeMs`: uploads that were
 * started but never completed, and files whose removal failed after their rows were deleted.
 * The age limit protects uploads in progress (an upload token is only valid for 30 minutes).
 */
export async function findOrphans({ minAgeMs }) {
  const known = new Set((await prisma.attachment.findMany({ select: { storedName: true } })).map((a) => a.storedName));
  const cutoff = Date.now() - minAgeMs;
  const orphans = [];
  let total = 0;
  for await (const object of storage.list()) {
    total += 1;
    if (!known.has(object.key) && object.modifiedAt.getTime() <= cutoff) orphans.push(object);
  }
  return { total, orphans };
}

// Daily housekeeping (Vercel cron, or the standalone server's timer for the first two steps).
export async function runMaintenance({ orphanMinAgeMs = 24 * 60 * 60 * 1000 } = {}) {
  const revoked = await purgeExpiredRevocations();
  // Finished challenges and reset links, ended sessions and security history older than 180 days.
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await prisma.authChallenge.deleteMany({ where: { expiresAt: { lt: dayAgo } } });
  await prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: dayAgo } } });
  await prisma.userSession.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: dayAgo } }] } });
  await prisma.securityEvent.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 180 * 24 * 60 * 60 * 1000) } } });
  // Shared demo accounts go back to their sample content once a day (only while they are switched on).
  // Runs before the orphan clean-up, which then also removes any demo file whose deletion failed.
  const demo = config.demoAccounts ? await resetDemoAccounts() : [];
  const limits = await limitStore.purge();
  const { total, orphans } = await findOrphans({ minAgeMs: orphanMinAgeMs });
  const failed = await storage.remove(orphans.map((o) => o.key));
  return {
    revokedTokensPurged: revoked.count,
    expiredLimitsPurged: Number(limits),
    storedObjects: total,
    orphansRemoved: orphans.length - failed.length,
    demoAccountsReset: demo.filter((d) => !d.error).length,
    demoResetFailures: demo.filter((d) => d.error).length,
  };
}

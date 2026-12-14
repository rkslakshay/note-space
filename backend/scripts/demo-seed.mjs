// Creates the shared demo accounts listed in src/lib/demo.js, or resets them to their starting content.
//
//   npm run demo:seed
//
// Touches only those demo addresses (see src/services/demoReset.js): every visitor is signed out, and
// everything the demo accounts hold is replaced by the sample notes. Other accounts are never read or
// changed. While DEMO_ACCOUNTS is on, the daily maintenance job does the same automatically.
import 'dotenv/config';
import { prisma } from '../src/lib/prisma.js';
import { DEMO_PASSWORD } from '../src/lib/demo.js';
import { resetDemoAccounts } from '../src/services/demoReset.js';

try {
  const results = await resetDemoAccounts();
  for (const r of results) {
    console.log(r.error ? `FAILED  ${r.email} (left as it was)` : `${r.created ? 'Created' : 'Reset'} ${r.email}: ${r.notes} notes${r.filesRemoved ? `, ${r.filesRemoved} attachment file(s) removed` : ''}${r.filesLeft ? `, ${r.filesLeft} file(s) left for orphan clean-up` : ''}`);
  }
  console.log(`Demo password for all accounts: ${DEMO_PASSWORD} (shown on the login page while DEMO_ACCOUNTS is on).`);
  if (results.some((r) => r.error)) process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}

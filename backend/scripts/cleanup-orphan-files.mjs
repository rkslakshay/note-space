// Finds stored attachment files that no database row refers to (uploads that were started but never
// completed, or files left behind if the server stopped between deleting rows and removing files).
// Works with either storage driver (STORAGE_DRIVER). Dry run by default; nothing is deleted without
// --confirm. Files younger than an hour are skipped, since an upload stores its file just before its
// row. Only NoteSpace's own object names are considered. The daily maintenance job (Vercel Cron)
// does the same with a 24-hour margin.
//
//   node scripts/cleanup-orphan-files.mjs             (preview)
//   node scripts/cleanup-orphan-files.mjs --confirm   (delete)
//
// Refuses to delete when NODE_ENV=production unless --allow-production is also given. Run it only
// against the database these files belong to: after a restore from an older backup, check first.
const args = process.argv.slice(2);
const confirm = args.includes('--confirm');
if (confirm && process.env.NODE_ENV === 'production' && !args.includes('--allow-production')) {
  console.error('NODE_ENV=production: refusing to delete. Add --allow-production if you are sure (take a backup first).');
  process.exit(1);
}

const { config } = await import('../src/config.js');
const { prisma } = await import('../src/lib/prisma.js');
const { storage } = await import('../src/storage/index.js');
const { findOrphans } = await import('../src/services/maintenance.js');

try {
  const { total, orphans } = await findOrphans({ minAgeMs: 60 * 60 * 1000 });
  const bytes = orphans.reduce((sum, f) => sum + f.size, 0);
  const where = config.storage.driver === 'local' ? config.uploadDir : `Supabase bucket "${config.storage.bucket}"`;
  console.log(`${total} attachment file(s) in ${where}, ${orphans.length} orphaned (${(bytes / 1024).toFixed(1)} KB).`);
  if (orphans.length && !confirm) {
    console.log('Dry run: nothing deleted. Re-run with --confirm to delete them.');
  } else if (orphans.length) {
    const failed = await storage.remove(orphans.map((o) => o.key));
    console.log(`Deleted ${orphans.length - failed.length} file(s)${failed.length ? `; ${failed.length} could not be deleted` : ''}.`);
  }
} finally {
  await prisma.$disconnect();
}

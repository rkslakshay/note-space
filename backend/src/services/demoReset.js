// Creates the shared demo accounts (lib/demo.js) or puts them back to their sample content. Used by
// `npm run demo:seed` and, while DEMO_ACCOUNTS is on, by the daily maintenance job.
//
// Safety: it looks up only the addresses in DEMO_ACCOUNTS and every write is scoped to those users' ids,
// so other accounts are never read or changed. Each account is reset in one transaction (a failure
// leaves that account as it was); stored files are removed only after the transaction commits, and a
// file that can't be removed is left for the orphan clean-up in the same maintenance job. Running it
// again gives the same result (no duplicates).
import bcrypt from 'bcrypt';
import { prisma } from '../lib/prisma.js';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, isDemoEmail } from '../lib/demo.js';
import { htmlToText, removeFiles } from './noteService.js';

const p = (...lines) => lines.map((l) => `<p>${l}</p>`).join('');
const ul = (...items) => `<ul>${items.map((i) => `<li><p>${i}</p></li>`).join('')}</ul>`;
const tasks = (...items) => `<ul data-type="taskList">${items.map(([done, text]) => `<li data-type="taskItem" data-checked="${done}"><p>${text}</p></li>`).join('')}</ul>`;

const CONTENT = {
  'maya@demo.notespace.test': {
    folders: [['Coursework', 'sky'], ['Reading', 'emerald']],
    tags: ['exams', 'biology', 'to-read'],
    notes: [
      { title: 'Welcome to your demo notebook', pinned: true, html: `<h2>Hi, I’m Maya’s demo account</h2>${p('This is a shared demo, so anything you change here can be seen by other visitors and is reset from time to time.', 'Try creating a note, adding a tag, searching with <strong>Ctrl + K</strong>, or opening a note’s history.')}${ul('Folders on the left group notes by subject.', 'Tags cut across folders.', 'Pinned notes stay at the top.')}` },
      { title: 'Cell biology: lecture 4', folder: 'Coursework', tags: ['biology'], html: `<h2>Membrane transport</h2>${ul('<strong>Passive</strong>: diffusion, osmosis, facilitated diffusion (no ATP).', '<strong>Active</strong>: pumps such as the Na⁺/K⁺-ATPase move ions against the gradient.', '<strong>Bulk</strong>: endocytosis and exocytosis.')}<blockquote><p>Exam tip: be able to sketch the sodium–potassium pump cycle.</p></blockquote>` },
      { title: 'Exam study plan', folder: 'Coursework', tags: ['exams'], pinned: true, html: `${p('Two weeks to go. One topic a day, past papers at the weekend.')}${tasks([true, 'Make a topic list from the syllabus'], [true, 'Cell structure and organelles'], [false, 'Membrane transport'], [false, 'Enzymes and metabolism'], [false, 'Past paper 2025 (timed)'])}` },
      { title: 'Reading list', folder: 'Reading', tags: ['to-read'], html: `${ul('<em>The Gene</em>: Siddhartha Mukherjee', '<em>I Contain Multitudes</em>: Ed Yong', '<em>The Vital Question</em>: Nick Lane')}${p('Library hold on <em>The Vital Question</em> until Friday.')}` },
    ],
  },
  'leo@demo.notespace.test': {
    folders: [['Drafts', 'violet'], ['Ideas', 'amber']],
    tags: ['short-story', 'research', 'characters'],
    notes: [
      { title: 'Welcome to your demo notebook', pinned: true, html: `<h2>Hi, I’m Leo’s demo account</h2>${p('This is a shared demo: other visitors can see your changes, and it is reset from time to time.', 'Open a draft and start typing. NoteSpace saves as you go and keeps a version history you can restore.')}` },
      { title: 'The lighthouse keeper (draft 2)', folder: 'Drafts', tags: ['short-story'], html: `${p('The lamp had not gone out in forty-one years, and Ines meant to keep it that way.', 'Each evening she climbed the hundred and twelve steps, counted them aloud, and wound the clockwork that turned the lens. Tonight, on the ninety-eighth step, she heard someone counting with her.')}` },
      { title: 'Story ideas', folder: 'Ideas', tags: ['short-story'], html: ul('A cartographer who maps places only after they disappear.', 'Two rival bakers forced to share one oven during a blackout.', 'A town where every clock runs at a different speed.') },
      { title: 'Characters: Ines', folder: 'Ideas', tags: ['characters'], html: `${ul('<strong>Age</strong>: 67', '<strong>Wants</strong>: to keep the light burning', '<strong>Fears</strong>: being the one who let it go dark', '<strong>Habit</strong>: counts everything out loud')}` },
      { title: 'Research: Fresnel lenses', tags: ['research'], html: `${p('Invented by Augustin-Jean Fresnel in 1822. Concentric rings of prisms bend light into a beam visible for miles while using far less glass than a solid lens.')}` },
    ],
  },
  'sam@demo.notespace.test': {
    folders: [['Projects', 'orange'], ['Meetings', 'teal']],
    tags: ['launch', 'action-items', 'q1'],
    notes: [
      { title: 'Welcome to your demo notebook', pinned: true, html: `<h2>Hi, I’m Sam’s demo account</h2>${p('This is a shared demo: other visitors can see your changes, and it is reset from time to time.', 'Try selecting several notes to move them to a folder at once, or drag a note onto a folder in the sidebar.')}` },
      { title: 'Mobile app launch plan', folder: 'Projects', tags: ['launch', 'q1'], pinned: true, html: `<h2>Goal</h2>${p('Ship version 1.0 to both app stores by 14 March.')}<h2>Milestones</h2>${tasks([true, 'Beta to 200 testers'], [true, 'Fix top 10 crash reports'], [false, 'Store listings and screenshots'], [false, 'Press kit'], [false, 'Launch-day support rota'])}` },
      { title: 'Weekly sync: 2 December', folder: 'Meetings', tags: ['action-items'], html: `<h2>Notes</h2>${ul('Crash rate down to 0.4% after the last fix.', 'Design wants one more round on onboarding.', 'Support asked for a FAQ before launch.')}<h2>Action items</h2>${tasks([false, 'Sam: book onboarding review'], [false, 'Priya: draft the FAQ'], [false, 'Jon: crash dashboard for launch week'])}` },
      { title: 'Q1 priorities', folder: 'Projects', tags: ['q1'], html: `<ol><li><p>Launch the mobile app.</p></li><li><p>Cut page load time by 30%.</p></li><li><p>Hire two engineers.</p></li></ol>` },
      { title: 'Retro template', folder: 'Meetings', html: `<h3>What went well</h3>${p('…')}<h3>What could be better</h3>${p('…')}<h3>What we will try next</h3>${p('…')}` },
    ],
  },
};


async function resetOne(account, passwordHash) {
  if (!isDemoEmail(account.email)) throw new Error(`Refusing to reset a non-demo address: ${account.email}`);
  const content = CONTENT[account.email];
  const { userId, created, files } = await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email: account.email }, select: { id: true } });
    let id;
    let stored = [];
    if (existing) {
      id = existing.id;
      stored = (await tx.attachment.findMany({ where: { userId: id }, select: { storedName: true } })).map((f) => f.storedName);
      await tx.note.deleteMany({ where: { userId: id } }); // versions, attachment rows and note tags cascade
      await tx.folder.deleteMany({ where: { userId: id } });
      await tx.tag.deleteMany({ where: { userId: id } });
      await tx.securityEvent.deleteMany({ where: { userId: id } });
      await tx.authChallenge.deleteMany({ where: { userId: id } });
      await tx.recoveryCode.deleteMany({ where: { userId: id } });
      await tx.passwordResetToken.deleteMany({ where: { userId: id } });
      await tx.userSession.deleteMany({ where: { userId: id } });
      // tokenVersion + 1 ends every visitor's session, so nobody keeps editing the old content.
      await tx.user.update({
        where: { id },
        data: { name: account.name, passwordHash, mfaEnabled: false, theme: null, notesView: null, tokenVersion: { increment: 1 } },
      });
    } else {
      id = (await tx.user.create({ data: { name: account.name, email: account.email, passwordHash }, select: { id: true } })).id;
    }
    const folders = {};
    for (const [name, color] of content.folders) folders[name] = (await tx.folder.create({ data: { userId: id, name, color } })).id;
    const tags = {};
    for (const name of content.tags) tags[name] = (await tx.tag.create({ data: { userId: id, name } })).id;
    // Oldest first, so the first note in the list is the newest.
    for (const note of [...content.notes].reverse()) {
      await tx.note.create({
        data: {
          userId: id, title: note.title, content: note.html, plainText: htmlToText(note.html), isPinned: !!note.pinned,
          folderId: note.folder ? folders[note.folder] : null,
          tags: { create: (note.tags ?? []).map((t) => ({ tagId: tags[t] })) },
        },
      });
    }
    return { userId: id, created: !existing, files: stored };
  }, { timeout: 30_000 });
  const failed = await removeFiles(files);
  return { email: account.email, userId, created, notes: content.notes.length, filesRemoved: files.length - failed.length, filesLeft: failed.length };
}

/** Resets every demo account; returns one result per account. One account failing doesn't stop the others. */
export async function resetDemoAccounts() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const results = [];
  for (const account of DEMO_ACCOUNTS) {
    try {
      results.push(await resetOne(account, passwordHash));
    } catch (err) {
      console.error(`Demo reset failed for ${account.email}: ${err.message}`);
      results.push({ email: account.email, error: true });
    }
  }
  return results;
}

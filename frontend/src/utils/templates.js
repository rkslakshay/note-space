// Note templates. Each one starts a NEW note (an existing note is never changed). Content is Tiptap HTML
// using only the editor's own nodes, so it is parsed by the editor's schema like any other note.
const p = (t = '') => `<p>${t}</p>`;
const h2 = (t) => `<h2>${t}</h2>`;
const tasks = (...items) => `<ul data-type="taskList">${items.map((t) => `<li data-checked="false" data-type="taskItem"><p>${t}</p></li>`).join('')}</ul>`;
const ul = (...items) => `<ul>${items.map((t) => `<li><p>${t}</p></li>`).join('')}</ul>`;

export const TEMPLATES = [
  {
    id: 'meeting', name: 'Meeting notes', description: 'Attendees, agenda, decisions and action items.',
    title: 'Meeting: ',
    content: `${h2('Attendees')}${ul('')}${h2('Agenda')}${ul('')}${h2('Notes')}${p()}${h2('Decisions')}${ul('')}${h2('Action items')}${tasks('')}`,
  },
  {
    id: 'lecture', name: 'Lecture notes', description: 'Key ideas, details, questions and a summary.',
    title: 'Lecture: ',
    content: `${h2('Key ideas')}${ul('')}${h2('Details')}${p()}${h2('Questions to follow up')}${tasks('')}${h2('Summary in my own words')}${p()}`,
  },
  {
    id: 'journal', name: 'Daily journal', description: 'Gratitude, priorities and a short reflection.',
    title: 'Journal',
    content: `${h2('Grateful for')}${ul('')}${h2('Today’s priorities')}${tasks('', '', '')}${h2('Notes')}${p()}${h2('Reflection')}${p()}`,
  },
  {
    id: 'project', name: 'Project plan', description: 'Goal, scope, milestones, risks and next steps.',
    title: 'Project: ',
    content: `${h2('Goal')}${p()}${h2('Scope')}${ul('In: ', 'Out: ')}${h2('Milestones')}${tasks('')}${h2('Risks')}${ul('')}${h2('Next steps')}${tasks('')}`,
  },
  {
    id: 'reading', name: 'Reading notes', description: 'Source, main argument, quotes and takeaways.',
    title: 'Reading: ',
    content: `${h2('Source')}${ul('Author: ', 'Title: ', 'Pages / chapter: ')}${h2('Main argument')}${p()}${h2('Quotes')}<blockquote>${p()}</blockquote>${h2('My takeaways')}${ul('')}`,
  },
  {
    id: 'weekly', name: 'Weekly review', description: 'Wins, lessons, open loops and next week’s focus.',
    title: 'Weekly review',
    content: `${h2('Wins')}${ul('')}${h2('What I learned')}${ul('')}${h2('Open loops')}${tasks('')}${h2('Focus for next week')}${tasks('', '', '')}`,
  },
];

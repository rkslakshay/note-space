// Calendar dates as YYYY-MM-DD strings in the user's own time zone. Daily notes are keyed by these, so
// "today" is the writer's local day, wherever the server is.
const pad = (n) => String(n).padStart(2, '0');

export const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayKey = () => dateKey(new Date());
export const isDateKey = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && dateKey(fromKey(s)) === s;

// Local midday avoids daylight-saving edges when adding days.
export const fromKey = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
export const addDays = (key, n) => {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
};

export const longDate = (key) => fromKey(key).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const monthLabel = (key) => fromKey(key).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

// The weeks shown for the month containing `key`, Monday first: 5–6 rows of 7 keys, with leading and
// trailing days from the neighbouring months.
export function monthGrid(key) {
  const first = fromKey(key);
  first.setDate(1);
  const offset = (first.getDay() + 6) % 7; // days before the 1st, Monday = 0
  const start = addDays(dateKey(first), -offset);
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells = Math.ceil((offset + daysInMonth) / 7) * 7;
  const keys = Array.from({ length: cells }, (_, i) => addDays(start, i));
  return Array.from({ length: cells / 7 }, (_, w) => keys.slice(w * 7, w * 7 + 7));
}

export const sameMonth = (a, b) => a.slice(0, 7) === b.slice(0, 7);
export const shiftMonth = (key, n) => {
  const d = fromKey(key);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return dateKey(d);
};

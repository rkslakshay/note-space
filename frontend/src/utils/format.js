const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

export function timeAgo(date) {
  const diff = (new Date(date).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day');
  return formatDate(date);
}

export function formatDate(date) {
  const d = new Date(date);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

export function formatDateTime(date) {
  return new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// Folder colour dots (folder identity, not UI chrome, so they keep fixed hues in both themes).
export const FOLDER_COLORS = {
  amber: { dot: 'bg-amber-400' },
  orange: { dot: 'bg-orange-500' },
  rose: { dot: 'bg-rose-400' },
  violet: { dot: 'bg-violet-400' },
  sky: { dot: 'bg-sky-400' },
  teal: { dot: 'bg-teal-400' },
  emerald: { dot: 'bg-emerald-400' },
  slate: { dot: 'bg-slate-400' },
};

export const folderColor = (c) => FOLDER_COLORS[c] || FOLDER_COLORS.amber;

export function formatTime(date) {
  return new Date(date).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

// Calendar label for grouping: Today, Yesterday, or a date.
export function dayLabel(date) {
  const d = new Date(date);
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}

// Coarse recency bucket for long note lists.
function recencyLabel(date) {
  const d = new Date(date);
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Earlier this week';
  if (days < 30) return 'This month';
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

// Splits date-sorted items into [{ label, items }] sections, preserving order.
export function groupByRecency(items, getDate) {
  const groups = [];
  for (const item of items) {
    const label = recencyLabel(getDate(item));
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, FileText, Plus } from 'lucide-react';
import { Button, IconButton, Notice } from '../components/ui';
import TopBar from '../components/TopBar';
import { notesApi, errorMessage } from '../api/client';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  addDays, isDateKey, longDate, monthGrid, monthLabel, sameMonth, shiftMonth, todayKey,
} from '../utils/dates';
import { timeAgo } from '../utils/format';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Daily notes: one note per day, in the writer's own time zone. The selected day lives in the URL
// (?date=YYYY-MM-DD) so it survives reloads and the back button.
export default function DailyPage() {
  useDocumentTitle('Daily notes');
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const today = todayKey();
  const selected = isDateKey(params.get('date')) ? params.get('date') : today;
  const select = useCallback((key) => setParams(key === today ? {} : { date: key }, { replace: true }), [setParams, today]);

  const weeks = useMemo(() => monthGrid(selected), [selected]);
  const from = weeks[0][0], to = weeks[weeks.length - 1][6];
  const [days, setDays] = useState(null); // Map date -> { id, title, updatedAt } for the visible weeks
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let live = true;
    setError('');
    notesApi.listDaily(from, to)
      .then((list) => live && setDays(new Map(list.map((d) => [d.date, d]))))
      .catch((err) => live && setError(errorMessage(err, 'Could not load your daily notes')));
    return () => { live = false; };
  }, [from, to]);

  const open = async (key = selected) => {
    setOpening(true);
    try {
      const { note, created } = await notesApi.openDaily(key);
      navigate(`/notes/${note.id}`, { state: { isNew: created } });
    } catch (err) {
      setError(errorMessage(err, 'Could not open the note for that day'));
      setOpening(false);
    }
  };

  // Arrow keys move through the calendar like a date picker; Enter opens the day's note.
  const onGridKey = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) {
      e.preventDefault();
      const next = addDays(selected, step);
      select(next);
      requestAnimationFrame(() => document.querySelector(`[data-day="${next}"]`)?.focus());
    } else if (e.key === 'Home') {
      e.preventDefault();
      select(today);
      requestAnimationFrame(() => document.querySelector(`[data-day="${today}"]`)?.focus());
    }
  };

  const current = days?.get(selected);

  return (
    <>
      <TopBar crumbs={[{ label: 'Home', to: '/' }, { label: 'Daily notes' }]} />
      <div className="mx-auto max-w-[760px] px-4 pb-16 pt-3 sm:px-8 lg:pt-5">
        <h1 className="title-page">Daily notes</h1>
        <p className="mt-1 text-sm text-fg-3">One note for each day. Pick a day to open or start its note.</p>

        {error && <Notice className="mt-4">{error}</Notice>}

        {/* Day navigation */}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <IconButton label="Previous day" icon={ChevronLeft} onClick={() => select(addDays(selected, -1))} />
          <h2 className="min-w-0 flex-1 text-center font-serif text-xl text-fg sm:flex-none sm:text-left" aria-live="polite">{longDate(selected)}</h2>
          <IconButton label="Next day" icon={ChevronRight} onClick={() => select(addDays(selected, 1))} />
          {selected !== today && <Button size="sm" variant="ghost" onClick={() => select(today)}>Today</Button>}
        </div>

        <div className="mt-4 rounded-card border border-line bg-surface p-4">
          {current ? (
            <div className="flex flex-wrap items-center gap-3">
              <FileText size={18} className="shrink-0 text-accent-text" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-fg">{current.title || 'Untitled'}</p>
                <p className="text-xs text-fg-3">Edited {timeAgo(current.updatedAt)}</p>
              </div>
              <Button variant="primary" size="sm" loading={opening} onClick={() => open()}>Open note</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <CalendarDays size={18} className="shrink-0 text-fg-3" aria-hidden="true" />
              <p className="min-w-0 flex-1 text-sm text-fg-3">{days ? 'No note for this day yet.' : 'Loading…'}</p>
              <Button variant="primary" size="sm" icon={Plus} loading={opening} disabled={!days} onClick={() => open()}>
                {selected === today ? 'Write today’s note' : 'Start a note for this day'}
              </Button>
            </div>
          )}
        </div>

        {/* Month calendar */}
        <section aria-labelledby="month-label" className="mt-6">
          <div className="mb-2 flex items-center gap-1">
            <h2 id="month-label" className="flex-1 text-sm font-semibold text-fg">{monthLabel(selected)}</h2>
            <IconButton label="Previous month" icon={ChevronLeft} onClick={() => select(shiftMonth(selected, -1))} />
            <IconButton label="Next month" icon={ChevronRight} onClick={() => select(shiftMonth(selected, 1))} />
          </div>
          <table className="w-full table-fixed border-collapse text-center" role="grid" aria-labelledby="month-label" onKeyDown={onGridKey}>
            <thead>
              <tr>{WEEKDAYS.map((d) => <th key={d} scope="col" className="pb-1 text-xs font-medium text-fg-3">{d}</th>)}</tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <tr key={week[0]}>
                  {week.map((key) => {
                    const has = days?.has(key);
                    const isSel = key === selected;
                    const label = `${longDate(key)}${has ? ', has a note' : ''}${key === today ? ', today' : ''}`;
                    return (
                      <td key={key} className="p-0.5">
                        <button
                          type="button"
                          data-day={key}
                          tabIndex={isSel ? 0 : -1}
                          aria-label={label}
                          aria-pressed={isSel}
                          onClick={() => select(key)}
                          onDoubleClick={() => open(key)}
                          className={`relative flex h-10 w-full items-center justify-center rounded-control text-sm transition-colors sm:h-12
                            ${isSel ? 'bg-accent font-semibold text-accent-fg' : 'hover:bg-surface-2'}
                            ${!isSel && !sameMonth(key, selected) ? 'text-fg-3/60' : ''}
                            ${!isSel && key === today ? 'ring-1 ring-inset ring-accent-text' : ''}`}
                        >
                          {Number(key.slice(8))}
                          {has && <span aria-hidden="true" className={`absolute bottom-1.5 h-1 w-1 rounded-full ${isSel ? 'bg-accent-fg' : 'bg-accent-text'}`} />}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-fg-3">Arrow keys move between days and Home jumps to today; double-click a day to open it.</p>
        </section>
      </div>
    </>
  );
}

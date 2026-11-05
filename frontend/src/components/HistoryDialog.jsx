import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, History, RotateCcw, X } from 'lucide-react';
import {
  Button, EmptyState, IconButton, Modal, Notice,
} from './ui';
import ReadOnlyContent from './editor/ReadOnlyContent';
import { versionsApi, errorMessage } from '../api/client';
import { useUI } from '../context/UIContext';
import { diffLines, htmlToLines } from '../utils/diff';
import { dayLabel, formatDateTime, formatTime, timeAgo } from '../utils/format';

const CURRENT = 'current';

function VersionItem({ id, selected, title, primary, secondary, excerpt, words, onSelect }) {
  return (
    <button
      type="button"
      role="option"
      id={`version-${id}`}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      onClick={() => onSelect(id)}
      className={`w-full rounded-control px-2.5 py-2 text-left transition-colors duration-100 ${selected ? 'bg-surface-3/70' : 'hover:bg-surface-2'}`}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-fg">{primary}</span>
        <span className="shrink-0 text-xs text-fg-3">{secondary}</span>
      </span>
      <span className="title-note mt-0.5 block truncate text-[14px] !text-fg-2">{title || 'Untitled'}</span>
      {excerpt !== undefined && (
        <span className="mt-0.5 flex gap-1.5 text-xs text-fg-3">
          <span className="min-w-0 flex-1 truncate">{excerpt || 'No content'}</span>
          {words !== undefined && <span className="shrink-0 tabular-nums">{words} word{words === 1 ? '' : 's'}</span>}
        </span>
      )}
    </button>
  );
}

function Changes({ before, after }) {
  const ops = useMemo(() => {
    const lines = diffLines(htmlToLines(before.content), htmlToLines(after.content));
    if (before.title !== after.title) {
      lines.unshift({ type: 'added', text: `Title: ${after.title || 'Untitled'}` });
      lines.unshift({ type: 'removed', text: `Title: ${before.title || 'Untitled'}` });
    }
    return lines;
  }, [before, after]);
  const removed = ops.filter((o) => o.type === 'removed').length;
  const added = ops.filter((o) => o.type === 'added').length;

  if (!removed && !added) return <p className="py-12 text-center text-[13px] text-fg-3">This version is identical to the current note.</p>;
  return (
    <div className="mx-auto max-w-[680px]">
      <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
        <span>If you restore this version:</span>
        {added > 0 && <span className="font-medium text-success-text">+{added} line{added === 1 ? '' : 's'} added</span>}
        {removed > 0 && <span className="font-medium text-danger-text">−{removed} line{removed === 1 ? '' : 's'} removed</span>}
      </p>
      <ol className="space-y-px text-[13.5px] leading-relaxed">
        {ops.map((op, i) => (
          <li key={i} className={`flex gap-2 rounded px-2 py-0.5 ${
            op.type === 'removed' ? 'bg-danger-soft text-danger-text'
              : op.type === 'added' ? 'bg-success-soft text-success-text'
              : 'text-fg-2'
          }`}>
            <span className="w-3 shrink-0 select-none text-center font-mono text-xs leading-[1.6rem]" aria-hidden="true">{op.type === 'removed' ? '−' : op.type === 'added' ? '+' : ''}</span>
            <span className="sr-only">{op.type === 'removed' ? 'Removed: ' : op.type === 'added' ? 'Added: ' : ''}</span>
            <span className={`min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] ${op.type === 'removed' ? 'line-through decoration-1' : ''}`}>{op.text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Version history browser. `getCurrent()` returns the note's live { title, content, updatedAt };
 * `onRestore(versionId)` performs the restore and resolves null on success, or { message, conflict }.
 */
export default function HistoryDialog({ open, onClose, noteId, getCurrent, canRestore, onRestore }) {
  const { confirm } = useUI();
  const [versions, setVersions] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(CURRENT);
  const [details, setDetails] = useState({});
  const [detailError, setDetailError] = useState('');
  const [tab, setTab] = useState('preview');
  const [pane, setPane] = useState('list'); // mobile: list | detail
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState(null);
  const [current, setCurrent] = useState(null);
  const listRef = useRef(null);

  const load = useCallback(async () => {
    setError('');
    setVersions(null);
    try {
      const list = await versionsApi.list(noteId);
      setVersions(list);
      setSelected(list[0]?.id ?? CURRENT);
    } catch (err) {
      setError(errorMessage(err, 'Could not load version history'));
    }
  }, [noteId]);

  useEffect(() => {
    if (!open) return;
    setCurrent(getCurrent());
    setDetails({});
    setTab('preview');
    setPane('list');
    setRestoreError(null);
    load();
  }, [open, load, getCurrent]);

  // Once the list has loaded, put keyboard focus on the selected version (arrow keys then navigate).
  useEffect(() => {
    if (!open || !versions) return undefined;
    const t = setTimeout(() => listRef.current?.querySelector('[aria-selected="true"]')?.focus(), 0);
    return () => clearTimeout(t);
  }, [open, versions]);

  // Fetch the selected version's full content on demand.
  useEffect(() => {
    if (!open || selected === CURRENT || details[selected]) return undefined;
    let active = true;
    setDetailError('');
    versionsApi.get(noteId, selected)
      .then((v) => active && setDetails((d) => ({ ...d, [v.id]: v })))
      .catch((err) => active && setDetailError(errorMessage(err, 'Could not load this version')));
    return () => { active = false; };
  }, [open, selected, details, noteId]);

  const items = versions ? [CURRENT, ...versions.map((v) => v.id)] : [];
  const select = (id) => { setSelected(id); setPane('detail'); setRestoreError(null); };

  const onListKey = (e) => {
    const i = items.indexOf(selected);
    const go = (to) => {
      e.preventDefault();
      const id = items[Math.max(0, Math.min(items.length - 1, to))];
      setSelected(id);
      setRestoreError(null);
      setTimeout(() => listRef.current?.querySelector(`#version-${CSS.escape(id)}`)?.focus(), 0);
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Enter') setPane('detail');
  };

  // Versions grouped by calendar day, newest first.
  const days = useMemo(() => {
    const out = [];
    for (const v of versions ?? []) {
      const label = dayLabel(v.createdAt);
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(v);
      else out.push({ label, items: [v] });
    }
    return out;
  }, [versions]);

  const shown = selected === CURRENT ? current : details[selected];
  const meta = versions?.find((v) => v.id === selected);

  const restore = async () => {
    const ok = await confirm({
      title: 'Restore this version?',
      message: `The note will be replaced with the version from ${formatDateTime(meta.createdAt)}. Your current text is saved to history first, so you can undo this.`,
      confirmText: 'Restore version',
    });
    if (!ok) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      setRestoreError(await onRestore(selected));
    } finally {
      setRestoring(false);
    }
  };

  const closeIfIdle = restoring ? () => {} : onClose;

  return (
    <Modal open={open} onClose={closeIfIdle} size="xl" labelledBy="history-title">
      <div className="flex h-full flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line pl-4 pr-2.5">
          {pane === 'detail' && (
            <IconButton label="Back to versions" icon={ArrowLeft} iconSize={17} className="-ml-1.5 md:hidden" onClick={() => setPane('list')} />
          )}
          <h2 id="history-title" className="title-note min-w-0 flex-1 truncate text-lg">Version history</h2>
          <IconButton label="Close version history" icon={X} iconSize={17} disabled={restoring} onClick={onClose} />
        </header>

        <div className="flex min-h-0 flex-1">
          {/* Version list */}
          <aside className={`min-h-0 w-full shrink-0 flex-col border-line bg-canvas md:flex md:w-[300px] md:border-r md:rounded-bl-dialog ${pane === 'list' ? 'flex' : 'hidden'}`}>
            {error ? (
              <div className="p-6 text-center">
                <p className="text-[13px] text-danger-text" role="alert">{error}</p>
                <Button size="sm" className="mt-3" onClick={load}>Try again</Button>
              </div>
            ) : !versions ? (
              <div className="space-y-2 p-3" aria-hidden="true">
                {Array.from({ length: 5 }, (_, i) => <div key={i} className="skeleton h-16 rounded-control" />)}
              </div>
            ) : (
              <div ref={listRef} role="listbox" aria-label="Versions" onKeyDown={onListKey}
                className="min-h-0 flex-1 overflow-y-auto p-2">
                <VersionItem id={CURRENT} selected={selected === CURRENT} onSelect={select} primary="Current version"
                  secondary={current ? timeAgo(current.updatedAt) : ''} title={current?.title} />
                {days.map((d) => (
                  <div key={d.label} role="group" aria-label={d.label} className="mt-3">
                    <p className="px-2.5 pb-1 text-[11px] font-medium text-fg-3">{d.label}</p>
                    <div className="space-y-px">
                      {d.items.map((v) => (
                        <VersionItem key={v.id} id={v.id} selected={selected === v.id} onSelect={select}
                          primary={formatTime(v.createdAt)} secondary={timeAgo(v.createdAt)} title={v.title} excerpt={v.excerpt} words={v.words} />
                      ))}
                    </div>
                  </div>
                ))}
                {versions.length === 0 && (
                  <EmptyState compact icon={History} title="No earlier versions yet"
                    message="Versions are saved automatically as you edit, at most one every few minutes while you keep typing." />
                )}
              </div>
            )}
          </aside>

          {/* Preview / changes */}
          <section className={`min-h-0 min-w-0 flex-1 flex-col md:flex ${pane === 'detail' ? 'flex' : 'hidden'}`} aria-label="Selected version">
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
              <div className="flex h-8 rounded-control bg-surface-2 p-0.5" role="tablist" aria-label="View">
                {[['preview', 'Preview'], ['changes', 'Changes']].map(([key, label]) => (
                  <button key={key} type="button" role="tab" aria-selected={tab === key} disabled={key === 'changes' && selected === CURRENT}
                    onClick={() => setTab(key)}
                    className={`rounded-md px-2.5 text-[13px] transition-[background-color,color,box-shadow] duration-100 disabled:opacity-40 ${tab === key ? 'bg-surface font-medium text-fg shadow-xs' : 'text-fg-3 hover:text-fg'}`}>
                    {label}
                  </button>
                ))}
              </div>
              <span className="min-w-0 flex-1 basis-32 truncate text-xs text-fg-3">
                {selected === CURRENT ? 'The note as it is now' : meta && formatDateTime(meta.createdAt)}
              </span>
              {selected !== CURRENT && (
                <Button variant="primary" size="sm" icon={RotateCcw} loading={restoring} disabled={!canRestore || !shown} onClick={restore}
                  title={canRestore ? undefined : 'Restore the note from Trash first'}>
                  Restore this version
                </Button>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-8">
              {restoreError && (
                <Notice icon={AlertTriangle} className="mx-auto mb-5 max-w-[680px]"
                  action={restoreError.conflict && <Button size="sm" onClick={() => window.location.reload()}>Reload note</Button>}>
                  {restoreError.message}
                </Notice>
              )}
              {!canRestore && selected !== CURRENT && (
                <Notice tone="warning" className="mx-auto mb-5 max-w-[680px]">This note is in Trash. Restore it from Trash to restore a version.</Notice>
              )}
              {detailError && selected !== CURRENT && !shown ? (
                <Notice>{detailError}</Notice>
              ) : !shown ? (
                <div className="mx-auto max-w-[680px] space-y-3" aria-hidden="true">
                  <div className="skeleton h-8 w-1/2" /><div className="skeleton h-3.5 w-full" /><div className="skeleton h-3.5 w-5/6" />
                </div>
              ) : tab === 'changes' && selected !== CURRENT ? (
                <Changes before={current} after={shown} />
              ) : (
                <article className="mx-auto max-w-[680px]">
                  <h1 className="title-note mb-5 text-[30px] leading-[1.15] [overflow-wrap:anywhere]">{shown.title || <span className="text-fg-4">Untitled</span>}</h1>
                  {shown.content ? <ReadOnlyContent html={shown.content} /> : <p className="text-[13px] text-fg-3">No content</p>}
                </article>
              )}
            </div>
          </section>
        </div>
      </div>
    </Modal>
  );
}

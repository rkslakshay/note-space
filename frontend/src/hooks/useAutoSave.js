import { useCallback, useEffect, useRef, useState } from 'react';
import { notesApi, errorMessage } from '../api/client';

const DEBOUNCE_MS = 800;
const RETRY_MS = 5000;

// Every mounted editor registers a drain function so logout can save pending edits first.
const activeSavers = new Set();

export async function flushPendingSaves() {
  await Promise.all([...activeSavers].map((drain) => drain()));
}

// If the session ends while edits are unsaved (expired, or the password was changed elsewhere), they
// are kept until the user is back, then offered for restoring (see NotePage). They are held in memory
// only, never in localStorage/sessionStorage, so note text is not written to disk in plaintext: they
// survive the in-app trip to the login page, not a reload or closed tab. While any are held, the
// browser asks before the tab is closed or reloaded. (Encrypted local drafts come with E2EE.)
const drafts = new Map(); // noteId -> { title?, content?, revision }
// Bumped whenever held drafts are cleared (logout, another account signing in). A save that started
// before that and fails afterwards must not bring its draft back.
let draftEpoch = 0;

function warnBeforeLeaving(e) {
  if (!drafts.size) return;
  e.preventDefault();
  e.returnValue = '';
}
if (typeof window !== 'undefined') window.addEventListener('beforeunload', warnBeforeLeaving);

export function readDraft(noteId) {
  return drafts.get(noteId) ?? null;
}

export function discardDraft(noteId) {
  drafts.delete(noteId);
}

export function clearDrafts() {
  drafts.clear();
  draftEpoch += 1;
}

export const hasHeldDrafts = () => drafts.size > 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Network failures, timeouts, rate limits and server errors are worth retrying; other 4xx are not.
const isRetryable = (err) => {
  const s = err.response?.status;
  return !s || s >= 500 || s === 408 || s === 429;
};

// keepalive lets the request finish while the tab is closing (body must be < 64 KB).
async function send(noteId, body, keepalive) {
  if (!keepalive) return notesApi.update(noteId, body);
  const res = await fetch(`/api/notes/${noteId}`, {
    method: 'PATCH', keepalive: true, credentials: 'include',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Save failed'), { response: { status: res.status, data } });
  return data.note;
}

/**
 * Debounced auto-save for a note's title + content.
 * - Only one request is in flight at a time; edits made meanwhile are queued and sent afterwards,
 *   so an older request can never land after a newer one. Every save (including the tab-close
 *   keepalive save) goes through this one queue.
 * - Each save carries the revision it was based on; the server rejects stale revisions (409).
 * - Failed payloads are kept; transient failures are retried while the editor is open.
 */
export function useAutoSave(noteId, initialRevision, onSaved) {
  const [status, setStatus] = useState('idle'); // idle | pending | saving | saved | error | conflict
  const [error, setError] = useState('');
  const revision = useRef(initialRevision);
  const pending = useRef(null);
  const inFlight = useRef(false);
  const timer = useRef(null);
  const retryTimer = useRef(null);
  const conflict = useRef(false);
  const mounted = useRef(true);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => { revision.current = initialRevision; }, [noteId, initialRevision]);

  const flush = useCallback(async ({ keepalive = false } = {}) => {
    clearTimeout(timer.current);
    clearTimeout(retryTimer.current);
    if (inFlight.current || !pending.current || conflict.current) return;
    const payload = pending.current;
    const epoch = draftEpoch;
    pending.current = null;
    inFlight.current = true;
    setStatus('saving');
    try {
      const note = await send(noteId, { ...payload, baseRevision: revision.current }, keepalive);
      revision.current = note.revision;
      onSavedRef.current?.(note);
      inFlight.current = false;
      if (pending.current) await flush();
      else setStatus('saved');
    } catch (err) {
      inFlight.current = false;
      // Keep the failed edit unless something newer has been queued since.
      pending.current = pending.current || payload;
      setError(errorMessage(err, 'Save failed'));
      if (err.response?.status === 401) {
        if (epoch === draftEpoch) drafts.set(noteId, { ...pending.current, revision: revision.current });
        setStatus('error');
      } else if (err.response?.status === 409) {
        conflict.current = true;
        setStatus('conflict');
      } else {
        setStatus('error');
        if (mounted.current && isRetryable(err)) retryTimer.current = setTimeout(flush, RETRY_MS);
      }
    }
  }, [noteId]);

  const schedule = useCallback((payload) => {
    pending.current = payload;
    setStatus((s) => (s === 'conflict' ? s : 'pending'));
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, DEBOUNCE_MS);
  }, [flush]);

  // Save everything now and wait for the queue to empty (bounded so logout can't hang).
  const drain = useCallback(async () => {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !conflict.current) {
      if (inFlight.current) await sleep(50);
      else if (pending.current) {
        await flush();
        if (pending.current && !inFlight.current) break; // failed; don't spin
      } else break;
    }
  }, [flush]);

  // On tab close: send pending edits with keepalive through the queue, and ask the user to stay.
  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (!pending.current && !inFlight.current) return;
      flush({ keepalive: true });
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [flush]);

  // Register for logout, and flush when leaving the page (navigating elsewhere in the app).
  useEffect(() => {
    mounted.current = true;
    activeSavers.add(drain);
    return () => {
      mounted.current = false;
      activeSavers.delete(drain);
      clearTimeout(retryTimer.current);
      flush();
    };
  }, [flush, drain]);

  // drain(): save everything pending and wait (used before logout and before restoring a version).
  // getRevision(): the revision of the last successful save, i.e. what the server should currently have.
  const getRevision = useCallback(() => revision.current, []);
  const isClean = useCallback(() => !pending.current && !inFlight.current && !conflict.current, []);

  return { status, error, schedule, flush, drain, getRevision, isClean };
}

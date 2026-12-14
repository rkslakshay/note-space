import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { installFakeApi } from '../test/fakeApi';
import { clearDrafts, discardDraft, flushPendingSaves, hasHeldDrafts, readDraft, useAutoSave } from './useAutoSave';

const NOTE = 'note-1';
const SECRET = 'TOP-SECRET-PLAINTEXT';
let fake;
let revision;

// Everything the browser could persist, flattened, so a test can prove note text is not in it.
function persistedText() {
  const dump = (s) => JSON.stringify(Object.fromEntries(Object.keys(s).map((k) => [k, s.getItem(k)])));
  return dump(localStorage) + dump(sessionStorage) + document.cookie + window.location.href;
}

function okSave() {
  return (req) => { revision += 1; return { data: { note: { id: NOTE, revision, ...req.body } } }; };
}

beforeEach(() => {
  vi.useFakeTimers();
  revision = 1;
  fake = installFakeApi({ 'PATCH /notes/:id': okSave() });
});

afterEach(() => {
  fake.restore();
  clearDrafts();
  vi.useRealTimers();
});

const mount = (onSaved) => renderHook(() => useAutoSave(NOTE, 1, onSaved));
const patches = () => fake.calls.filter((c) => c.method === 'PATCH');

describe('useAutoSave', () => {
  it('debounces edits into one save of the latest content, based on the current revision', async () => {
    const onSaved = vi.fn();
    const { result } = mount(onSaved);
    act(() => { result.current.schedule({ content: 'a' }); result.current.schedule({ content: 'ab' }); });
    expect(result.current.status).toBe('pending');
    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(patches()).toHaveLength(1);
    expect(patches()[0].body).toEqual({ content: 'ab', baseRevision: 1 });
    expect(result.current.status).toBe('saved');
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ revision: 2 }));
    act(() => result.current.schedule({ content: 'abc' }));
    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(patches()[1].body.baseRevision).toBe(2);
  });

  it('never has two saves in flight: edits made meanwhile are sent afterwards, newest last', async () => {
    let release;
    fake.route('PATCH /notes/:id', (req) => new Promise((resolve) => { release = () => { revision += 1; resolve({ data: { note: { id: NOTE, revision, ...req.body } } }); }; }));
    const { result } = mount();
    act(() => result.current.schedule({ content: 'first' }));
    await act(() => vi.advanceTimersByTimeAsync(900));
    act(() => result.current.schedule({ content: 'second' }));
    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(patches()).toHaveLength(1); // still waiting on the first
    fake.route('PATCH /notes/:id', okSave());
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(10); });
    expect(patches().map((p) => p.body.content)).toEqual(['first', 'second']);
    expect(patches()[1].body.baseRevision).toBe(2);
    expect(result.current.status).toBe('saved');
  });

  it('stops on a conflict (409) and sends nothing more', async () => {
    fake.route('PATCH /notes/:id', () => ({ status: 409, data: { error: 'This note was changed elsewhere' } }));
    const { result } = mount();
    act(() => result.current.schedule({ content: 'x' }));
    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(result.current.status).toBe('conflict');
    act(() => result.current.schedule({ content: 'y' }));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(patches()).toHaveLength(1);
    expect(result.current.isClean()).toBe(false);
  });

  it('keeps a failed edit and retries server errors and network failures', async () => {
    fake.route('PATCH /notes/:id', () => ({ status: 500, data: { error: 'Internal server error' } }));
    const { result } = mount();
    act(() => result.current.schedule({ content: 'keep me' }));
    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(result.current.status).toBe('error');
    fake.route('PATCH /notes/:id', () => { throw new Error('offline'); });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(result.current.error).toBe('Cannot reach the server');
    fake.route('PATCH /notes/:id', okSave());
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(patches().map((p) => p.body.content)).toEqual(['keep me', 'keep me', 'keep me']);
    expect(result.current.status).toBe('saved');
    expect(result.current.isClean()).toBe(true);
  });

  it('does not retry client errors other than 408/429', async () => {
    fake.route('PATCH /notes/:id', () => ({ status: 400, data: { error: 'Bad request' } }));
    const { result } = mount();
    act(() => result.current.schedule({ content: 'x' }));
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(patches()).toHaveLength(1);
    expect(result.current.status).toBe('error');
  });
});

describe('unsaved edits when the session ends (401)', () => {
  async function expire(content = `${SECRET} body`, title = `${SECRET} title`) {
    fake.route('PATCH /notes/:id', () => ({ status: 401, data: { error: 'Session expired, please log in again' } }));
    const hook = mount();
    act(() => hook.result.current.schedule({ title, content }));
    await act(() => vi.advanceTimersByTimeAsync(900));
    return hook;
  }

  it('holds them in memory for restoring after the user logs back in', async () => {
    const { result } = await expire();
    expect(result.current.status).toBe('error');
    expect(readDraft(NOTE)).toEqual({ title: `${SECRET} title`, content: `${SECRET} body`, revision: 1 });
    expect(hasHeldDrafts()).toBe(true);
  });

  it('never writes them to localStorage, sessionStorage, cookies or the URL', async () => {
    await expire();
    expect(persistedText()).not.toContain(SECRET);
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith('ns-draft'))).toEqual([]);
  });

  it('asks the browser to warn before the tab is closed or reloaded while any are held', async () => {
    // As in the app: the session ends, the editor unmounts (redirect to login), the draft stays held.
    const { unmount } = await expire();
    unmount();
    const held = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
    discardDraft(NOTE);
    const none = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(none);
    expect(none.defaultPrevented).toBe(false);
  });

  it('forgets them when discarded or cleared (logout)', async () => {
    await expire();
    clearDrafts();
    expect(readDraft(NOTE)).toBeNull();
    expect(hasHeldDrafts()).toBe(false);
  });

  it('a save that fails after the drafts were cleared (logout, another account) does not bring them back', async () => {
    let answer;
    fake.route('PATCH /notes/:id', () => new Promise((resolve) => { answer = resolve; }));
    const { result } = mount();
    act(() => result.current.schedule({ content: `${SECRET} late` }));
    await act(() => vi.advanceTimersByTimeAsync(900));
    clearDrafts(); // e.g. the user logged out while this save was still in flight
    await act(async () => { answer({ status: 401, data: { error: 'Session expired' } }); await vi.advanceTimersByTimeAsync(10); });
    expect(readDraft(NOTE)).toBeNull();
    expect(hasHeldDrafts()).toBe(false);
  });

  it('is gone after a reload: a fresh module has nothing to offer', async () => {
    await expire();
    vi.resetModules();
    const fresh = await import('./useAutoSave');
    expect(fresh.readDraft(NOTE)).toBeNull();
  });

  it('clears nothing on a successful save, and a successful save holds nothing', async () => {
    const { result } = mount();
    act(() => result.current.schedule({ content: 'fine' }));
    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(readDraft(NOTE)).toBeNull();
  });
});

describe('flushPendingSaves (used before logout)', () => {
  it('saves pending edits immediately instead of waiting for the debounce', async () => {
    const { result } = mount();
    act(() => result.current.schedule({ content: 'last words' }));
    await act(async () => { const p = flushPendingSaves(); await vi.advanceTimersByTimeAsync(50); await p; });
    expect(patches().map((p) => p.body.content)).toEqual(['last words']);
  });
});

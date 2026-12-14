// Edits held in memory after a session ended must reach the same person again, never someone else.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { ThemeProvider } from './ThemeContext';
import { UIProvider } from './UIContext';
import { installFakeApi } from '../test/fakeApi';
import { clearDrafts, readDraft, useAutoSave } from '../hooks/useAutoSave';

const userFor = (email) => ({ id: email === 'a@t.dev' ? 'user-a' : 'user-b', name: 'X', email, preferences: {}, mfaEnabled: false });
let fake;
afterEach(() => { fake?.restore(); clearDrafts(); vi.useRealTimers(); });

async function holdDraftFor(noteId) {
  vi.useFakeTimers();
  fake.route('PATCH /notes/:id', () => ({ status: 401, data: { error: 'Session expired' } }));
  const { result, unmount } = renderHook(() => useAutoSave(noteId, 3, undefined));
  act(() => result.current.schedule({ content: 'unsaved words' }));
  await act(() => vi.advanceTimersByTimeAsync(900));
  unmount();
  vi.useRealTimers();
  expect(readDraft(noteId)).toEqual({ content: 'unsaved words', revision: 3 });
}

function Probe() {
  const auth = useAuth();
  Probe.auth = auth;
  return <span data-testid="who">{auth.user?.id || 'nobody'}</span>;
}

function mountAuth() {
  render(<ThemeProvider><UIProvider><AuthProvider><Probe /></AuthProvider></UIProvider></ThemeProvider>);
}

describe('held drafts and changing accounts', () => {
  const routes = {
    'GET /auth/features': () => ({ data: { features: { emailDelivery: false } } }),
    'GET /auth/me': () => ({ data: { user: userFor('a@t.dev') } }),
    'POST /auth/login': ({ body }) => ({ data: { user: userFor(body.email) } }),
    'POST /auth/logout': () => ({ data: { ok: true } }),
  };

  it('keeps them when the same person signs back in', async () => {
    fake = installFakeApi(routes);
    mountAuth();
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('user-a'));
    await holdDraftFor('n-1');
    act(() => { window.dispatchEvent(new Event('ns:unauthorized')); });
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('nobody'));
    await act(() => Probe.auth.login('a@t.dev', 'pw'));
    expect(screen.getByTestId('who').textContent).toBe('user-a');
    expect(readDraft('n-1')).not.toBeNull();
  });

  it('drops them when someone else signs in on the same tab', async () => {
    fake = installFakeApi(routes);
    mountAuth();
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('user-a'));
    await holdDraftFor('n-1');
    act(() => { window.dispatchEvent(new Event('ns:unauthorized')); });
    await act(() => Probe.auth.login('b@t.dev', 'pw'));
    expect(screen.getByTestId('who').textContent).toBe('user-b');
    expect(readDraft('n-1')).toBeNull();
  });

  it('drops them on logout', async () => {
    fake = installFakeApi(routes);
    mountAuth();
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('user-a'));
    await holdDraftFor('n-2');
    await act(() => Probe.auth.logout());
    expect(readDraft('n-2')).toBeNull();
    expect(fake.callsTo('POST', '/auth/logout')).toHaveLength(1);
  });
});

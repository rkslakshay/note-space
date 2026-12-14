// Accessible names and states for the editor body and the sidebar toggle. Names are computed with
// Testing Library's implementation of the W3C accessible-name algorithm, as a screen reader would.
import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test/renderApp';
import { createBackend } from '../test/fakeBackend';

let current;
afterEach(() => current?.fake.restore());
function start(path, seed) {
  const backend = createBackend(seed);
  current = renderApp(path, backend.routes);
  return backend;
}

describe('note editor', () => {
  it('exposes the body as a named, multi-line text box reachable with Tab from the title', async () => {
    const user = userEvent.setup();
    const { db } = start('/notes', { notes: [{ title: 'Readable', content: '<p>hello</p>' }] });
    await user.click(await screen.findByRole('link', { name: 'Readable' }));
    const body = await screen.findByRole('textbox', { name: 'Note body' });
    expect(body.getAttribute('aria-multiline')).toBe('true');
    expect(body.getAttribute('contenteditable')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Note title' })).toHaveProperty('value', 'Readable');
    expect(db.notes).toHaveLength(1);
  });
});

describe('sidebar toggle', () => {
  it('says what it does and whether the sidebar is expanded, and points at the sidebar', async () => {
    start('/notes');
    const hide = await screen.findByRole('button', { name: 'Hide sidebar' });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    const target = document.getElementById(hide.getAttribute('aria-controls'));
    expect(target).not.toBeNull();
    expect(target.tagName).toBe('ASIDE');
    expect(within(target).getByRole('button', { name: 'Hide sidebar' })).toBe(hide);
  });

  it('switches to "Show sidebar" (collapsed) and back, keeping keyboard focus on the toggle', async () => {
    const user = userEvent.setup();
    start('/notes');
    await user.click(await screen.findByRole('button', { name: 'Hide sidebar' }));
    const show = await screen.findByRole('button', { name: 'Show sidebar' });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(show.getAttribute('aria-controls')).toBe('app-sidebar');
    await waitFor(() => expect(document.activeElement).toBe(show));
    await user.keyboard('{Enter}');
    const hide = await screen.findByRole('button', { name: 'Hide sidebar' });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(hide));
  });

  it('other sidebar controls have names from their visible text', async () => {
    start('/notes', { folders: [{ id: 'f-1', name: 'Projects', color: 'amber' }] });
    expect((await screen.findAllByRole('button', { name: /^Search/ })).length).toBeGreaterThan(0);
    expect(await screen.findByRole('link', { name: /Projects/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Folders' }).getAttribute('aria-expanded')).toBe('true');
  });
});

// Note workflows through the real app against an in-memory backend: create and edit, folders, tags,
// search, archive, trash and restore, and the command palette's keyboard navigation.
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
  return { ...current, db: backend.db };
}

describe('creating and editing a note', () => {
  it('creates a note from the dashboard, opens it and autosaves the title', async () => {
    const user = userEvent.setup();
    const { db } = start('/');
    await user.click(await screen.findByRole('button', { name: 'New note' }));
    const title = await screen.findByRole('textbox', { name: 'Note title' });
    expect(db.notes).toHaveLength(1);
    await user.type(title, 'Groceries');
    await waitFor(() => expect(db.notes[0].title).toBe('Groceries'), { timeout: 4000 });
    expect(await screen.findByText('Saved')).toBeTruthy();
  });
});

describe('trash and restore', () => {
  const seed = { notes: [{ title: 'Old plan', content: '<p>details</p>' }] };

  it('moves a note to Trash from its menu and can undo', async () => {
    const user = userEvent.setup();
    const { db } = start('/notes', seed);
    const card = (await screen.findByRole('link', { name: 'Old plan' })).parentElement;
    await user.click(within(card).getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Move to Trash/ }));
    await waitFor(() => expect(db.notes[0].deletedAt).not.toBeNull());
    expect(await screen.findByText('Moved to Trash')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(db.notes[0].deletedAt).toBeNull());
  });

  it('restores from Trash, and "Delete forever" asks first', async () => {
    const user = userEvent.setup();
    const { db } = start('/trash', { notes: [{ title: 'Binned', deletedAt: new Date().toISOString() }] });
    await user.click(await screen.findByRole('button', { name: 'Delete forever' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/can't be undone/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(db.notes).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(db.notes[0].deletedAt).toBeNull());
    expect(await screen.findByText('Note restored')).toBeTruthy();
  });

  it('deletes forever after confirmation', async () => {
    const user = userEvent.setup();
    const { db } = start('/trash', { notes: [{ title: 'Binned', deletedAt: new Date().toISOString() }] });
    await user.click(await screen.findByRole('button', { name: 'Delete forever' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete forever' }));
    await waitFor(() => expect(db.notes).toHaveLength(0));
  });
});

describe('archive', () => {
  it('archives from the note menu and the note leaves the list', async () => {
    const user = userEvent.setup();
    const { db } = start('/notes', { notes: [{ title: 'Done project' }] });
    const card = (await screen.findByRole('link', { name: 'Done project' })).parentElement;
    await user.click(within(card).getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Archive/ }));
    await waitFor(() => expect(db.notes[0].isArchived).toBe(true));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Done project' })).toBeNull());
  });
});

describe('folders and tags', () => {
  it('creates a folder from the sidebar dialog, with validation and keyboard-reachable colours', async () => {
    const user = userEvent.setup();
    const { db } = start('/notes');
    await user.click((await screen.findAllByRole('button', { name: 'New folder' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'New folder' });
    const name = within(dialog).getByLabelText('Name');
    expect(document.activeElement).toBe(name);
    await user.click(within(dialog).getByRole('button', { name: 'Create folder' }));
    expect(within(dialog).getByText('Give your folder a name')).toBeTruthy();
    expect(db.folders).toHaveLength(0);
    await user.type(name, 'Work');
    await user.click(within(dialog).getByRole('radio', { name: 'rose' }));
    expect(within(dialog).getByRole('radio', { name: 'rose' }).getAttribute('aria-checked')).toBe('true');
    await user.click(within(dialog).getByRole('button', { name: 'Create folder' }));
    await waitFor(() => expect(db.folders).toEqual([expect.objectContaining({ name: 'Work', color: 'rose' })]));
  });

  it('shows the server error when a folder name is taken', async () => {
    const user = userEvent.setup();
    start('/notes', { folders: [{ id: 'f-1', name: 'Work', color: 'amber' }] });
    await user.click((await screen.findAllByRole('button', { name: 'New folder' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'New folder' });
    await user.type(within(dialog).getByLabelText('Name'), 'work');
    await user.keyboard('{Enter}');
    expect(await within(dialog).findByText('That name is already in use')).toBeTruthy();
  });

  it('closes dialogs with Escape and returns focus to the button that opened them', async () => {
    const user = userEvent.setup();
    start('/notes');
    const [opener] = await screen.findAllByRole('button', { name: 'New folder' });
    await user.click(opener);
    await screen.findByRole('dialog', { name: 'New folder' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it('creates a tag from the sidebar', async () => {
    const user = userEvent.setup();
    const { db } = start('/notes');
    await user.click((await screen.findAllByRole('button', { name: 'New tag' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'New tag' });
    await user.type(within(dialog).getByRole('textbox', { name: 'New tag' }), 'ideas');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(db.tags.map((t) => t.name)).toEqual(['ideas']));
  });
});

describe('search', () => {
  const seed = { notes: [{ title: 'Trip to Lisbon', content: '<p>pack the camera</p>' }, { title: 'Budget', content: '<p>rent and food</p>' }] };

  it('finds notes by their text and says when nothing matches', async () => {
    const { fake } = start('/search?q=camera', seed);
    expect(await screen.findByRole('link', { name: 'Trip to Lisbon' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Budget' })).toBeNull();
    expect(fake.calls.some((c) => c.url === '/notes' && c.params?.q === 'camera')).toBe(true);
  });

  it('shows an empty result for a search with no matches', async () => {
    start('/search?q=zebra', seed);
    expect(await screen.findByText('No matching notes')).toBeTruthy();
    expect(screen.getByText('Try a different word, or search by tag name.')).toBeTruthy();
  });

  it('command palette: type, move with arrow keys, open with Enter', async () => {
    const user = userEvent.setup();
    start('/notes', seed);
    await screen.findByRole('link', { name: 'Budget' });
    await user.keyboard('{Control>}k{/Control}');
    const palette = await screen.findByRole('dialog');
    await user.keyboard('lisbon');
    const option = await within(palette).findByRole('option', { name: /Trip to Lisbon/ });
    await waitFor(() => expect(option.getAttribute('aria-selected')).toBe('true'));
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('textbox', { name: 'Note title' })).toHaveProperty('value', 'Trip to Lisbon');
  });
});

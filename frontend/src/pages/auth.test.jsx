// Sign-up, sign-in, sign-out and their error states, through the real app routes and auth context.
import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, USER } from '../test/renderApp';

let current;
afterEach(() => current?.fake.restore());
const start = (path, routes) => { current = renderApp(path, routes); return current; };

describe('login', () => {
  it('labels every field and moves focus to the first problem on an empty submit', async () => {
    const user = userEvent.setup();
    start('/login');
    const email = await screen.findByLabelText('Email');
    expect(screen.getByLabelText('Password')).toHaveProperty('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Enter a valid email address')).toBeTruthy();
    expect(screen.getByText('Enter your password')).toBeTruthy();
    expect(document.activeElement).toBe(email);
    expect(current.fake.callsTo('POST', '/auth/login')).toHaveLength(0);
  });

  it('shows the server error for wrong credentials and stays on the page', async () => {
    const user = userEvent.setup();
    start('/login', { 'POST /auth/login': () => ({ status: 401, data: { error: 'Invalid email or password' } }) });
    await user.type(await screen.findByLabelText('Email'), 'tess@t.dev');
    await user.type(screen.getByLabelText('Password'), 'wrong password');
    await user.keyboard('{Enter}');
    expect((await screen.findByRole('alert')).textContent).toContain('Invalid email or password');
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeTruthy();
  });

  it('signs in with the keyboard alone and opens the app', async () => {
    const user = userEvent.setup();
    start('/login', { 'POST /auth/login': (req) => ({ data: { user: { ...USER, email: req.body.email } } }) });
    await user.click(await screen.findByLabelText('Email'));
    await user.keyboard('Tess@T.dev');
    await user.tab();
    await user.keyboard('correct horse battery');
    await user.keyboard('{Enter}');
    expect(await screen.findByText(/Good (morning|afternoon|evening|night), Tess/)).toBeTruthy();
    expect(current.fake.callsTo('POST', '/auth/login')[0].body).toEqual({ email: 'Tess@T.dev', password: 'correct horse battery' });
  });

  it('goes to the second step when two-step sign-in is on, without signing in yet', async () => {
    const user = userEvent.setup();
    start('/login', {
      'POST /auth/login': () => ({ data: { mfaRequired: true, method: 'email', email: 'te•••@t.dev', emailSent: true, expiresAt: '2030-01-01T00:00:00Z', resendAvailableAt: '2030-01-01T00:00:00Z' } }),
    });
    await user.type(await screen.findByLabelText('Email'), 'tess@t.dev');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(screen.getByText('te•••@t.dev')).toBeTruthy();
    expect(current.fake.callsTo('GET', '/dashboard')).toHaveLength(0);
  });

  it('links to password recovery, carrying the typed email', async () => {
    const user = userEvent.setup();
    start('/login');
    await user.type(await screen.findByLabelText('Email'), 'tess@t.dev');
    await user.click(screen.getByRole('link', { name: 'Forgot password?' }));
    expect(await screen.findByRole('heading', { name: 'Forgot your password?' })).toBeTruthy();
    expect(screen.getByLabelText('Email')).toHaveProperty('value', 'tess@t.dev');
  });
});

describe('registration', () => {
  it('creates the account and opens the app immediately, with no verification step', async () => {
    const user = userEvent.setup();
    start('/register', { 'POST /auth/register': (req) => ({ status: 201, data: { user: { ...USER, name: req.body.name } } }) });
    await user.type(await screen.findByLabelText('Name'), 'Tess');
    await user.type(screen.getByLabelText('Email'), 'tess@t.dev');
    await user.type(screen.getByLabelText('Password'), 'a long enough password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/Good (morning|afternoon|evening|night), Tess/)).toBeTruthy();
    expect(screen.queryByText(/verif/i)).toBeNull();
  });

  it('rejects short passwords before calling the server', async () => {
    const user = userEvent.setup();
    start('/register');
    await user.type(await screen.findByLabelText('Name'), 'Tess');
    await user.type(screen.getByLabelText('Email'), 'tess@t.dev');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Use at least 8 characters')).toBeTruthy();
    expect(current.fake.callsTo('POST', '/auth/register')).toHaveLength(0);
  });

  it('shows "already exists" on the email field', async () => {
    const user = userEvent.setup();
    start('/register', { 'POST /auth/register': () => ({ status: 409, data: { error: 'An account with this email already exists' } }) });
    await user.type(await screen.findByLabelText('Name'), 'Tess');
    await user.type(screen.getByLabelText('Email'), 'tess@t.dev');
    await user.type(screen.getByLabelText('Password'), 'a long enough password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('An account with this email already exists')).toBeTruthy();
  });
});

describe('session', () => {
  it('shows a retry screen, not the login page, when the server cannot be reached', async () => {
    start('/', { 'GET /auth/me': () => ({ status: 503, data: { error: 'The service is temporarily unavailable, please try again' } }) });
    expect(await screen.findByText("Can't reach NoteSpace")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('logs out from the account menu: the server session ends and the login page shows', async () => {
    const user = userEvent.setup();
    start('/notes', { 'GET /auth/me': () => ({ data: { user: USER } }) });
    await user.click(await screen.findByRole('button', { name: 'Account and settings' }));
    const menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: /log out/i }));
    await waitFor(() => expect(current.fake.callsTo('POST', '/auth/logout')).toHaveLength(1));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
  });

  it('sends people who are signed out to the login page from app routes', async () => {
    start('/settings');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
  });
});

// Renders the whole app (same providers as main.jsx) at a given path, against the fake API.
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import ErrorBoundary from '../components/ErrorBoundary';
import { AuthProvider } from '../context/AuthContext';
import { ThemeProvider } from '../context/ThemeContext';
import { UIProvider } from '../context/UIContext';
import { installFakeApi } from './fakeApi';

export const USER = { id: 'u-1', name: 'Tess', email: 'tess@t.dev', createdAt: '2026-11-01T00:00:00Z', preferences: { theme: null, notesView: null }, mfaEnabled: false };

export const emptyWorkspace = {
  'GET /auth/features': () => ({ data: { features: { emailDelivery: true } } }),
  'GET /auth/me': () => ({ status: 401, data: { error: 'Authentication required' } }),
  'GET /dashboard': () => ({ data: { stats: { notes: 0, folders: 0, tags: 0, pinned: 0, archived: 0, trash: 0 }, recent: [], pinned: [] } }),
  'GET /folders': () => ({ data: { folders: [] } }),
  'GET /tags': () => ({ data: { tags: [] } }),
  'GET /notes': () => ({ data: { notes: [], hasMore: false } }),
  'POST /auth/logout': () => ({ data: { ok: true } }),
};

export function renderApp(path, routes = {}) {
  const fake = installFakeApi({ ...emptyWorkspace, ...routes });
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider>
        <UIProvider>
          <AuthProvider>
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
          </AuthProvider>
        </UIProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
  return { ...view, fake };
}

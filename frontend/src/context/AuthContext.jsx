import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { clearDrafts, flushPendingSaves } from '../hooks/useAutoSave';
import { accountApi, errorMessage } from '../api/client';
import { useTheme } from './ThemeContext';
import { useUI } from './UIContext';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState('');
  // What the server offers (whether it can send email, for two-step sign-in and password resets).
  // Known before anyone signs in.
  // null until the server has answered.
  const [features, setFeatures] = useState(null);
  useEffect(() => {
    api.get('/auth/features').then((r) => setFeatures(r.data.features)).catch(() => {});
  }, []);
  const { setPreference } = useTheme();
  const { toast } = useUI();

  // Anything but a 401 means the session couldn't be checked, not that there is none, so the app
  // offers a retry instead of showing the login page to someone who is logged in.
  const checkSession = useCallback(() => {
    setLoading(true);
    setBootError('');
    return api.get('/auth/me')
      .then((r) => setUser(r.data.user))
      .catch((err) => {
        setUser(null);
        if (err.response?.status !== 401) setBootError(errorMessage(err));
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    checkSession();
    const onUnauthorized = () => setUser(null);
    window.addEventListener('ns:unauthorized', onUnauthorized);
    return () => window.removeEventListener('ns:unauthorized', onUnauthorized);
  }, [checkSession]);

  // Edits held in memory after a session ended belong to that account: if someone else signs in on
  // this tab, they are dropped rather than kept around.
  const lastUserId = useRef(null);
  useEffect(() => {
    if (!user) return;
    if (lastUserId.current && lastUserId.current !== user.id) clearDrafts();
    lastUserId.current = user.id;
  }, [user]);

  // The account's theme wins over this device's once known; until one is chosen the device's stays.
  const accountTheme = user?.preferences?.theme;
  useEffect(() => {
    if (accountTheme) setPreference(accountTheme);
  }, [accountTheme, setPreference]);

  // Applies a preference right away and saves it to the account.
  const savePreferences = useCallback(async (patch) => {
    if (patch.theme) setPreference(patch.theme);
    setUser((u) => u && { ...u, preferences: { ...u.preferences, ...patch } });
    try {
      await accountApi.updatePreferences(patch);
    } catch (err) {
      if (err.response?.status !== 401) toast('Applied here, but it could not be saved to your account', 'error');
    }
  }, [setPreference, toast]);

  // The session is already over on the server (account deleted): forget it on this device too.
  const endSession = useCallback(() => {
    clearDrafts();
    setUser(null);
  }, []);

  // Resolves to null when signed in, or to the pending second step ({ mfaRequired, email, ... }).
  const login = useCallback(async (email, password) => {
    const r = await api.post('/auth/login', { email, password });
    if (r.data.mfaRequired) return r.data;
    setUser(r.data.user);
    return null;
  }, []);

  // The new account is signed in straight away.
  const register = useCallback(async (name, email, password) => {
    const r = await api.post('/auth/register', { name, email, password });
    setUser(r.data.user);
  }, []);

  const logout = useCallback(async () => {
    // Save open edits while the session is still valid.
    await flushPendingSaves().catch(() => {});
    await api.post('/auth/logout').catch(() => {});
    clearDrafts();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, setUser, loading, bootError, checkSession, login, register, logout, savePreferences, endSession, features }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

// Grid or list: the account's choice, else what this browser used before preferences were saved.
export function useNotesView() {
  const { user } = useAuth();
  if (user?.preferences?.notesView) return user.preferences.notesView;
  try { return localStorage.getItem('ns-view') === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

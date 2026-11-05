import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api/client';
import { flushPendingSaves } from '../hooks/useAutoSave';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/auth/me')
      .then((r) => setUser(r.data.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
    const onUnauthorized = () => setUser(null);
    window.addEventListener('ns:unauthorized', onUnauthorized);
    return () => window.removeEventListener('ns:unauthorized', onUnauthorized);
  }, []);

  const login = useCallback(async (email, password) => {
    const r = await api.post('/auth/login', { email, password });
    setUser(r.data.user);
  }, []);

  const register = useCallback(async (name, email, password) => {
    const r = await api.post('/auth/register', { name, email, password });
    setUser(r.data.user);
  }, []);

  const logout = useCallback(async () => {
    // Save open edits while the session is still valid.
    await flushPendingSaves().catch(() => {});
    await api.post('/auth/logout').catch(() => {});
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

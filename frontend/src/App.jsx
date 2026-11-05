import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { PageLoader } from './components/ui';
import AppLayout from './components/AppLayout';
import AuthPage from './pages/AuthPage';
import Dashboard from './pages/Dashboard';
import NotesPage from './pages/NotesPage';

// The editor (Tiptap) is the heaviest part of the bundle; load it on demand.
const NotePage = lazy(() => import('./pages/NotePage'));

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader fullScreen />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return children;
}

function GuestOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <PageLoader fullScreen />;
  return user ? <Navigate to="/" replace /> : children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<GuestOnly><AuthPage mode="login" /></GuestOnly>} />
      <Route path="/register" element={<GuestOnly><AuthPage mode="register" /></GuestOnly>} />
      <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route index element={<Dashboard />} />
        <Route path="notes" element={<NotesPage kind="all" />} />
        <Route path="notes/:id" element={<Suspense fallback={<PageLoader />}><NotePage /></Suspense>} />
        <Route path="pinned" element={<NotesPage kind="pinned" />} />
        <Route path="archive" element={<NotesPage kind="archive" />} />
        <Route path="trash" element={<NotesPage kind="trash" />} />
        <Route path="search" element={<NotesPage kind="search" />} />
        <Route path="folders/:id" element={<NotesPage kind="folder" />} />
        <Route path="tags/:id" element={<NotesPage kind="tag" />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

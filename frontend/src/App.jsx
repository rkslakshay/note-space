import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { RotateCcw, WifiOff } from 'lucide-react';
import { useAuth } from './context/AuthContext';
import { Button, EmptyState, PageLoader } from './components/ui';
import AppLayout from './components/AppLayout';
import AuthPage from './pages/AuthPage';
import Dashboard from './pages/Dashboard';
import NotesPage from './pages/NotesPage';

// The editor (Tiptap) is the heaviest part of the bundle; load it on demand.
const NotePage = lazy(() => import('./pages/NotePage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const DailyPage = lazy(() => import('./pages/DailyPage'));
const MfaPage = lazy(() => import('./pages/MfaPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
// Public pages are separate chunks: the app doesn't download them, and they don't download the app's pages.
const Landing = lazy(() => import('./pages/Landing'));
const LegalPage = lazy(() => import('./pages/LegalPage'));

const publicPage = (page) => <Suspense fallback={<PageLoader fullScreen />}>{page}</Suspense>;

function RequireAuth({ children }) {
  const { user, loading, bootError, checkSession } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader fullScreen />;
  if (bootError) {
    return (
      <EmptyState icon={WifiOff} title="Can't reach NoteSpace" message="The server isn't responding. Your notes are safe; try again in a moment."
        action={<Button icon={RotateCcw} onClick={checkSession}>Try again</Button>} />
    );
  }
  // Signed out, the home address is the landing page; everything else asks to log in first.
  if (!user && location.pathname === '/') return publicPage(<Landing />);
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return children;
}

// Only paths inside the app: "//host" or "/\host" would be read by the browser as another site.
const safeReturnPath = (from) => (typeof from === 'string' && /^\/(?![/\\])/.test(from) ? from : '/');

function GuestOnly({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader fullScreen />;
  // Logging in lands here first, so this is what returns people to the page they were on.
  return user ? <Navigate to={safeReturnPath(location.state?.from)} replace /> : children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/welcome" element={publicPage(<Landing />)} />
      <Route path="/privacy" element={publicPage(<LegalPage doc="privacy" />)} />
      <Route path="/terms" element={publicPage(<LegalPage doc="terms" />)} />
      <Route path="/login" element={<GuestOnly><AuthPage mode="login" /></GuestOnly>} />
      <Route path="/login/verify" element={<GuestOnly>{publicPage(<MfaPage />)}</GuestOnly>} />
      <Route path="/forgot-password" element={<GuestOnly>{publicPage(<ForgotPasswordPage />)}</GuestOnly>} />
      {/* Not guest-only: a reset link may be opened in a browser where someone is signed in. */}
      <Route path="/reset-password" element={publicPage(<ResetPasswordPage />)} />
      <Route path="/register" element={<GuestOnly><AuthPage mode="register" /></GuestOnly>} />
      <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route index element={<Dashboard />} />
        <Route path="notes" element={<NotesPage kind="all" />} />
        <Route path="notes/:id" element={<Suspense fallback={<PageLoader />}><NotePage /></Suspense>} />
        <Route path="daily" element={<Suspense fallback={<PageLoader />}><DailyPage /></Suspense>} />
        <Route path="pinned" element={<NotesPage kind="pinned" />} />
        <Route path="archive" element={<NotesPage kind="archive" />} />
        <Route path="trash" element={<NotesPage kind="trash" />} />
        <Route path="search" element={<NotesPage kind="search" />} />
        <Route path="folders/:id" element={<NotesPage kind="folder" />} />
        <Route path="tags/:id" element={<NotesPage kind="tag" />} />
        <Route path="settings" element={<Suspense fallback={<PageLoader />}><SettingsPage /></Suspense>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

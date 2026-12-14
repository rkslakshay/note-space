import { useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import CommandPalette from './CommandPalette';
import ShortcutsDialog from './ShortcutsDialog';
import ErrorBoundary from './ErrorBoundary';
import DemoBanner from './DemoBanner';
import { WorkspaceProvider } from '../context/WorkspaceContext';
import { LayoutContext } from '../context/LayoutContext';

function readCollapsed() {
  try { return localStorage.getItem('ns-sidebar-collapsed') === '1'; } catch { return false; }
}

// The app frame: a quiet sidebar and one raised sheet holding the current page.
export default function AppLayout() {
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  // Focus mode (editor): the sidebar steps aside so only the writing column remains.
  const [focusMode, setFocusMode] = useState(false);
  const location = useLocation();
  const main = useRef(null);

  const layout = useMemo(() => ({
    collapsed,
    toggleCollapsed: () => setCollapsed((c) => {
      try { localStorage.setItem('ns-sidebar-collapsed', c ? '0' : '1'); } catch { /* ignore */ }
      return !c;
    }),
    openDrawer: () => setDrawer(true),
    openPalette: () => setPalette(true),
    openShortcuts: () => setShortcuts(true),
    focusMode,
    setFocusMode,
  }), [collapsed, focusMode]);

  // Global shortcuts: Ctrl/Cmd+K opens the command palette, Ctrl/Cmd+\ toggles the sidebar.
  useEffect(() => {
    const onKey = (e) => {
      // "?" anywhere outside a text field lists the keyboard shortcuts.
      const typing = e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.key === '?' && !typing && !e.ctrlKey && !e.metaKey && !document.querySelector('[role="dialog"]')) { e.preventDefault(); setShortcuts(true); }
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); }
      if (e.key === '\\') { e.preventDefault(); layout.toggleCollapsed(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layout]);

  // Each page starts at the top; the mobile drawer closes on navigation.
  useEffect(() => {
    setDrawer(false);
    if (main.current) {
      main.current.scrollTop = 0;
      main.current.removeAttribute('data-scrolled');
    }
  }, [location.pathname]);

  // Mobile drawer: Escape closes it, and the page behind doesn't scroll.
  useEffect(() => {
    if (!drawer) return undefined;
    const onKey = (e) => e.key === 'Escape' && setDrawer(false);
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [drawer]);

  return (
    <WorkspaceProvider>
      <LayoutContext.Provider value={layout}>
        <a href="#main" className="sr-only z-[80] rounded-control bg-surface px-3 py-2 text-sm font-medium text-fg shadow-md focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
          Skip to content
        </a>
        <div className="flex h-full bg-sidebar">
          <aside id="app-sidebar" aria-label="Sidebar" className={`hidden shrink-0 overflow-hidden transition-[width] duration-200 ease-out lg:block ${focusMode ? 'w-0' : collapsed ? 'w-[60px]' : 'w-[248px]'}`} inert={focusMode || undefined}>
            <Sidebar rail={collapsed} />
          </aside>

          {drawer && (
            <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
              <div className="absolute inset-0 animate-fade-in bg-scrim" onClick={() => setDrawer(false)} aria-hidden="true" />
              <aside className="absolute inset-y-0 left-0 w-[85%] max-w-[300px] animate-slide-in-left shadow-lg">
                <Sidebar onNavigate={() => setDrawer(false)} onClose={() => setDrawer(false)} />
              </aside>
            </div>
          )}

          <div className={`min-w-0 flex-1 lg:py-2 lg:pr-2 ${focusMode ? 'lg:pl-2' : ''}`}>
            <main
              id="main"
              ref={main}
              tabIndex={-1}
              onScroll={(e) => e.currentTarget.toggleAttribute('data-scrolled', e.currentTarget.scrollTop > 4)}
              className="relative h-full overflow-y-auto bg-canvas outline-none lg:rounded-card lg:shadow-sheet"
            >
              <DemoBanner />
              <ErrorBoundary key={location.pathname}><Outlet /></ErrorBoundary>
            </main>
          </div>
        </div>
        <CommandPalette open={palette} onClose={() => setPalette(false)} onShortcuts={() => setShortcuts(true)} />
        <ShortcutsDialog open={shortcuts} onClose={() => setShortcuts(false)} />
      </LayoutContext.Provider>
    </WorkspaceProvider>
  );
}

import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Menu as MenuIcon, Plus, Search } from 'lucide-react';
import { Button, FolderDot, IconButton, Logo } from './ui';
import { useCreateNote } from '../hooks/useCreateNote';
import { useLayout } from '../context/LayoutContext';

export function Breadcrumbs({ crumbs }) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1 text-[13px]">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <Fragment key={c.to || c.label}>
              {i > 0 && <ChevronRight size={13} className="shrink-0 text-fg-4" aria-hidden="true" />}
              <li className="flex min-w-0 items-center gap-1.5">
                {c.color && <FolderDot color={c.color} />}
                {last || !c.to
                  ? <span className="truncate font-medium text-fg" aria-current={last ? 'page' : undefined}>{c.label}</span>
                  : <Link to={c.to} className="truncate rounded text-fg-3 transition-colors hover:text-fg">{c.label}</Link>}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}

// The consistent header of every app screen: navigation context on the left, contextual actions on
// the right. On phones it also holds the drawer button; global search and new-note are always here.
export default function TopBar({ crumbs, leading, actions, newNote = {}, hideNewNote = false, hideSearchOnPhone = false, quiet = false }) {
  const { openDrawer, openPalette } = useLayout();
  const { createNote, creating } = useCreateNote();

  return (
    <header className={`ns-topbar sticky top-0 z-30 flex h-12 items-center gap-1 border-b border-transparent bg-canvas px-2 transition-[opacity,border-color] duration-300 sm:px-3 lg:px-4 ${quiet ? 'opacity-35 hover:opacity-100 focus-within:opacity-100' : ''}`}>
      <IconButton label="Open menu" icon={MenuIcon} iconSize={18} className="lg:hidden" onClick={openDrawer} />
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {leading}
        {crumbs && (
          <>
            {/* Phones show the page title in the page itself, so the bar carries the brand instead. */}
            <div className="pl-1 sm:hidden"><Logo /></div>
            <div className="min-w-0 max-sm:hidden"><Breadcrumbs crumbs={crumbs} /></div>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {actions}
        <IconButton label="Search" shortcut="Ctrl K" icon={Search} className={`lg:hidden ${hideSearchOnPhone ? 'max-sm:hidden' : ''}`} onClick={openPalette} />
        {!hideNewNote && (
          <Button variant="primary" size="sm" icon={Plus} loading={creating} className="ml-1 max-sm:!w-8 max-sm:!px-0" aria-label="New note" onClick={() => createNote(newNote)}>
            <span className="max-sm:hidden">New note</span>
          </Button>
        )}
      </div>
    </header>
  );
}

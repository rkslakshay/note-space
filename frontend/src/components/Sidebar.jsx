import { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Archive, CalendarDays, ChevronDown, ChevronsUpDown, FileText, Hash, Home, LogOut, Monitor, Moon, MoreHorizontal,
  Keyboard, PanelLeftClose, PanelLeftOpen, Pencil, Pin, Plus, Search, Settings, Sun, Trash2, X,
} from 'lucide-react';
import {
  FolderDot, IconButton, Logo, Menu, MenuItem, MenuLabel, MenuSeparator, Tooltip,
} from './ui';
import FolderDialog from './FolderDialog';
import { NOTE_DRAG_TYPE } from './NoteCard';
import PromptDialog from './PromptDialog';
import { foldersApi, notesApi, tagsApi, errorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLayout } from '../context/LayoutContext';
import { useTheme } from '../context/ThemeContext';
import { useUI } from '../context/UIContext';
import { useWorkspace } from '../context/WorkspaceContext';

const primaryNav = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/notes', label: 'All notes', icon: FileText },
  { to: '/pinned', label: 'Pinned', icon: Pin },
  { to: '/daily', label: 'Daily notes', icon: CalendarDays },
];
const secondaryNav = [
  { to: '/archive', label: 'Archive', icon: Archive },
  { to: '/trash', label: 'Trash', icon: Trash2 },
];

const rowCls = ({ isActive }) =>
  `group/row flex h-8 items-center gap-2.5 rounded-control px-2 text-[13px] transition-colors duration-100 ${
    isActive
      ? 'bg-canvas font-medium text-fg shadow-xs [&_svg]:!text-accent-text'
      : 'text-fg-2 hover:bg-sidebar-hover hover:text-fg'
  }`;
const railCls = ({ isActive }) =>
  `flex h-9 w-9 items-center justify-center rounded-control transition-colors duration-100 ${
    isActive ? 'bg-canvas text-accent-text shadow-xs' : 'text-fg-3 hover:bg-sidebar-hover hover:text-fg'
  }`;

function readSections() {
  try { return JSON.parse(localStorage.getItem('ns-sidebar-sections')) || {}; } catch { return {}; }
}

function Section({ id, title, onAdd, addLabel, children, collapsed, onToggle }) {
  return (
    <section className="mt-5" aria-label={title}>
      <div className="group/section flex h-6 items-center pl-2 pr-0.5">
        <button
          type="button"
          onClick={() => onToggle(id)}
          aria-expanded={!collapsed}
          className="flex flex-1 items-center gap-1 rounded text-xs font-medium text-fg-3 transition-colors hover:text-fg"
        >
          {title}
          <ChevronDown size={12} className={`opacity-0 transition-[transform,opacity] duration-150 group-hover/section:opacity-100 group-focus-within/section:opacity-100 [@media(hover:none)]:opacity-100 ${collapsed ? '-rotate-90 !opacity-100' : ''}`} aria-hidden="true" />
        </button>
        <IconButton label={addLabel} icon={Plus} iconSize={14}
          className="!h-6 !w-6 opacity-0 transition-opacity hover:!bg-sidebar-hover group-hover/section:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          onClick={onAdd} />
      </div>
      {!collapsed && <div className="mt-0.5 space-y-px">{children}</div>}
    </section>
  );
}

// Folder/tag row: the menu sits beside the link (not inside it) so menu clicks never navigate.
// Folder rows also accept notes dragged from a list (`onDropNotes`).
function Row({ to, count, onEdit, onDelete, onDropNotes, children }) {
  const [over, setOver] = useState(false);
  const accepts = (e) => onDropNotes && e.dataTransfer.types.includes(NOTE_DRAG_TYPE);
  const drop = onDropNotes ? {
    onDragOver: (e) => { if (accepts(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop: (e) => {
      if (!accepts(e)) return;
      e.preventDefault();
      setOver(false);
      try { onDropNotes(JSON.parse(e.dataTransfer.getData(NOTE_DRAG_TYPE))); } catch { /* not ours */ }
    },
  } : {};
  return (
    <div className={`group/item relative rounded-control transition-shadow duration-100 ${over ? 'bg-accent-soft shadow-[inset_0_0_0_1.5px_var(--accent-text)]' : ''}`} {...drop}>
      <NavLink to={to} className={(s) => `${rowCls(s)} pr-8`}>{children}</NavLink>
      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs tabular-nums text-fg-3 transition-opacity group-hover/item:opacity-0 group-focus-within/item:opacity-0 [@media(hover:none)]:hidden">{count || ''}</span>
      <div className="absolute right-1 top-1/2 flex -translate-y-1/2 opacity-0 transition-opacity group-hover/item:opacity-100 group-focus-within/item:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(hover:none)]:opacity-100">
        <Menu className="w-40" trigger={({ toggle }) => (
          <button type="button" onClick={toggle} aria-label="Options" className="icon-btn !h-6 !w-6"><MoreHorizontal size={14} /></button>
        )}>
          <MenuItem icon={Pencil} onClick={onEdit}>Rename</MenuItem>
          <MenuItem icon={Trash2} danger onClick={onDelete}>Delete</MenuItem>
        </Menu>
      </div>
    </div>
  );
}

const THEMES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

function AccountMenu({ rail }) {
  const { user, logout, savePreferences } = useAuth();
  const { openShortcuts } = useLayout();
  const { preference } = useTheme();
  const navigate = useNavigate();
  const initial = user?.name?.[0]?.toUpperCase();
  const avatar = (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-fg" aria-hidden="true">{initial}</span>
  );
  return (
    <Menu align="left" className="w-56" trigger={({ toggle }) => (rail ? (
      <Tooltip label={user?.name}>
        <button type="button" onClick={toggle} className="flex h-9 w-9 items-center justify-center rounded-control transition-colors hover:bg-sidebar-hover" aria-label="Account and settings">{avatar}</button>
      </Tooltip>
    ) : (
      <button type="button" onClick={toggle} className="flex w-full items-center gap-2.5 rounded-control px-2 py-1.5 text-left transition-colors hover:bg-sidebar-hover" aria-label="Account and settings">
        {avatar}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium leading-tight text-fg">{user?.name}</span>
          <span className="block truncate text-xs leading-tight text-fg-3">{user?.email}</span>
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-fg-3" aria-hidden="true" />
      </button>
    ))}>
      <div className="px-2 py-1.5">
        <p className="truncate text-[13px] font-medium text-fg">{user?.name}</p>
        <p className="truncate text-xs text-fg-3">{user?.email}</p>
      </div>
      <MenuSeparator />
      <MenuLabel>Theme</MenuLabel>
      {THEMES.map(({ value, label, icon }) => (
        <MenuItem key={value} icon={icon} checked={preference === value} onClick={() => savePreferences({ theme: value })}>{label}</MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem icon={Settings} onClick={() => navigate('/settings')}>Settings</MenuItem>
      <MenuItem icon={Keyboard} onClick={openShortcuts}>Keyboard shortcuts</MenuItem>
      <MenuItem icon={LogOut} onClick={logout}>Log out</MenuItem>
    </Menu>
  );
}

// Full sidebar, or an icon rail when `rail` is set (desktop collapsed state).
export default function Sidebar({ rail = false, onNavigate, onClose }) {
  const { collapsed, toggleCollapsed: toggleLayout, openPalette } = useLayout();
  // The toggle is replaced by its counterpart (Hide <-> Show), so move keyboard focus to the new one.
  const toggleCollapsed = () => {
    const hadFocus = document.activeElement?.getAttribute('aria-controls') === 'app-sidebar';
    toggleLayout();
    if (hadFocus) setTimeout(() => document.querySelector('[aria-controls="app-sidebar"]')?.focus(), 0);
  };
  const { toast, confirm } = useUI();
  const { folders, tags, refresh } = useWorkspace();
  const navigate = useNavigate();
  const location = useLocation();
  const [sections, setSections] = useState(readSections);
  const [folderDialog, setFolderDialog] = useState({ open: false, folder: null });
  const [tagDialog, setTagDialog] = useState({ open: false, tag: null });

  const toggleSection = (id) => setSections((s) => {
    const next = { ...s, [id]: !s[id] };
    try { localStorage.setItem('ns-sidebar-sections', JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  });

  const deleteFolder = async (folder) => {
    const ok = await confirm({
      title: `Delete “${folder.name}”?`,
      message: 'The folder will be removed. Notes inside it are kept and moved to All notes.',
      confirmText: 'Delete folder', danger: true,
    });
    if (!ok) return;
    try {
      await foldersApi.remove(folder.id);
      await refresh();
      toast('Folder deleted');
      if (location.pathname === `/folders/${folder.id}`) navigate('/notes');
    } catch (err) { toast(errorMessage(err), 'error'); }
  };

  const deleteTag = async (tag) => {
    const ok = await confirm({
      title: `Delete tag #${tag.name}?`, message: 'The tag will be removed from all notes. Notes are not deleted.',
      confirmText: 'Delete tag', danger: true,
    });
    if (!ok) return;
    try {
      await tagsApi.remove(tag.id);
      await refresh();
      toast('Tag deleted');
      if (location.pathname === `/tags/${tag.id}`) navigate('/notes');
    } catch (err) { toast(errorMessage(err), 'error'); }
  };

  const moveNotes = async (folder, ids) => {
    const results = await Promise.allSettled(ids.map((id) => notesApi.update(id, { folderId: folder.id })));
    const moved = results.filter((r) => r.status === 'fulfilled').length;
    await refresh().catch(() => {});
    window.dispatchEvent(new Event('ns:notes-changed'));
    if (moved === ids.length) toast(`${moved === 1 ? 'Note' : `${moved} notes`} moved to ${folder.name}`);
    else toast(`${moved} of ${ids.length} notes moved to ${folder.name}`, 'error');
  };

  const saveTag = async (name) => {
    if (tagDialog.tag) await tagsApi.update(tagDialog.tag.id, name);
    else await tagsApi.create(name);
    await refresh();
    toast(tagDialog.tag ? 'Tag renamed' : 'Tag created');
  };

  const dialogs = (
    <>
      <FolderDialog open={folderDialog.open} folder={folderDialog.folder}
        onClose={() => setFolderDialog({ open: false, folder: null })}
        onSaved={(f) => !folderDialog.folder && navigate(`/folders/${f.id}`)} />
      <PromptDialog open={tagDialog.open} title={tagDialog.tag ? 'Rename tag' : 'New tag'} placeholder="Tag name" maxLength={40}
        initialValue={tagDialog.tag?.name || ''} submitText={tagDialog.tag ? 'Save' : 'Create tag'}
        onSubmit={saveTag} onClose={() => setTagDialog({ open: false, tag: null })} />
    </>
  );

  if (rail) {
    const railLink = ({ to, label, icon: Icon, end }) => (
      <Tooltip key={to} label={label}>
        <NavLink to={to} end={end} aria-label={label} className={railCls}><Icon size={17} aria-hidden="true" /></NavLink>
      </Tooltip>
    );
    return (
      <div className="flex h-full flex-col items-center py-2.5">
        <IconButton label="Show sidebar" shortcut="Ctrl \" icon={PanelLeftOpen} iconSize={17} className="!h-9 !w-9 hover:!bg-sidebar-hover" onClick={toggleCollapsed} aria-expanded="false" aria-controls="app-sidebar" />
        <div className="mt-2 flex flex-col items-center gap-0.5">
          <IconButton label="Search" shortcut="Ctrl K" icon={Search} iconSize={17} className="!h-9 !w-9 hover:!bg-sidebar-hover" onClick={openPalette} />
        </div>
        <nav aria-label="Main" className="no-scrollbar mt-3 flex min-h-0 flex-1 flex-col items-center gap-0.5 overflow-y-auto">
          {primaryNav.map(railLink)}
          {folders.length > 0 && <span className="my-2 h-px w-5 shrink-0 bg-line-strong" aria-hidden="true" />}
          {folders.map((f) => (
            <Tooltip key={f.id} label={f.name}>
              <NavLink to={`/folders/${f.id}`} aria-label={`Folder: ${f.name}`} className={railCls}><FolderDot color={f.color} className="h-2.5 w-2.5" /></NavLink>
            </Tooltip>
          ))}
        </nav>
        <div className="mt-2 flex flex-col items-center gap-0.5">
          {secondaryNav.map(railLink)}
          <div className="mt-1"><AccountMenu rail /></div>
        </div>
        {dialogs}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-sidebar" onClick={(e) => e.target.closest('a') && onNavigate?.()}>
      <div className="flex h-12 shrink-0 items-center justify-between pl-3.5 pr-2 lg:mt-1">
        <Logo />
        {onClose
          ? <IconButton label="Close menu" icon={X} iconSize={18} className="hover:!bg-sidebar-hover" onClick={onClose} />
          : !collapsed && <IconButton label="Hide sidebar" shortcut="Ctrl \" icon={PanelLeftClose} iconSize={16} className="hover:!bg-sidebar-hover" onClick={toggleCollapsed} aria-expanded="true" aria-controls="app-sidebar" />}
      </div>

      <div className="space-y-px px-2 pt-1">
        <button type="button" onClick={() => { onClose?.(); openPalette(); }}
          className="group/row flex h-8 w-full items-center gap-2.5 rounded-control px-2 text-[13px] text-fg-2 transition-colors duration-100 hover:bg-sidebar-hover hover:text-fg">
          <Search size={16} className="shrink-0 text-fg-3" aria-hidden="true" />
          <span className="flex-1 text-left">Search</span>
          <kbd className="kbd !border-transparent !bg-transparent max-lg:hidden">Ctrl K</kbd>
        </button>
      </div>

      <nav className="no-scrollbar mt-px min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label="Main">
        <div className="space-y-px">
          {primaryNav.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={rowCls}>
              <Icon size={16} className="shrink-0 text-fg-3" aria-hidden="true" /> {label}
            </NavLink>
          ))}
        </div>

        <Section id="folders" title="Folders" collapsed={sections.folders} onToggle={toggleSection}
          onAdd={() => setFolderDialog({ open: true, folder: null })} addLabel="New folder">
          {folders.length === 0 && (
            <button type="button" onClick={() => setFolderDialog({ open: true, folder: null })} className="flex h-8 w-full items-center gap-2.5 rounded-control px-2 text-[13px] text-fg-3 transition-colors hover:bg-sidebar-hover hover:text-fg-2">
              <Plus size={14} aria-hidden="true" /> New folder
            </button>
          )}
          {folders.map((f) => (
            <Row key={f.id} to={`/folders/${f.id}`} count={f.noteCount}
              onEdit={() => setFolderDialog({ open: true, folder: f })} onDelete={() => deleteFolder(f)} onDropNotes={(ids) => moveNotes(f, ids)}>
              <span className="flex w-4 shrink-0 justify-center"><FolderDot color={f.color} /></span>
              <span className="flex-1 truncate">{f.name}</span>
            </Row>
          ))}
        </Section>

        <Section id="tags" title="Tags" collapsed={sections.tags} onToggle={toggleSection}
          onAdd={() => setTagDialog({ open: true, tag: null })} addLabel="New tag">
          {tags.length === 0 && (
            <button type="button" onClick={() => setTagDialog({ open: true, tag: null })} className="flex h-8 w-full items-center gap-2.5 rounded-control px-2 text-[13px] text-fg-3 transition-colors hover:bg-sidebar-hover hover:text-fg-2">
              <Plus size={14} aria-hidden="true" /> New tag
            </button>
          )}
          {tags.map((t) => (
            <Row key={t.id} to={`/tags/${t.id}`} count={t.noteCount}
              onEdit={() => setTagDialog({ open: true, tag: t })} onDelete={() => deleteTag(t)}>
              <Hash size={14} className="w-4 shrink-0 text-fg-3" aria-hidden="true" />
              <span className="flex-1 truncate">{t.name}</span>
            </Row>
          ))}
        </Section>
      </nav>

      <div className="space-y-px px-2 pb-1">
        {secondaryNav.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={rowCls}>
            <Icon size={16} className="shrink-0 text-fg-3" aria-hidden="true" /> {label}
          </NavLink>
        ))}
      </div>
      <div className="px-2 pb-2 pt-1"><AccountMenu /></div>
      {dialogs}
    </div>
  );
}

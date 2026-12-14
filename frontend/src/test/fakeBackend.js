// A small stateful backend for UI tests: notes, folders and tags kept in memory and served through
// the fake API with the same request and response shapes as the real routes.
import { emptyWorkspace, USER } from './renderApp';

let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const now = () => new Date().toISOString();

export function createBackend({ notes = [], folders = [], tags = [] } = {}) {
  const db = { notes: notes.map((n) => ({ ...blankNote(), ...n })), folders: [...folders], tags: [...tags] };

  function blankNote() {
    return { id: id(), title: '', content: '', revision: 0, isPinned: false, isArchived: false, deletedAt: null, folderId: null, tagIds: [], createdAt: now(), updatedAt: now() };
  }
  const folderOf = (n) => db.folders.find((f) => f.id === n.folderId) || null;
  const tagsOf = (n) => db.tags.filter((t) => n.tagIds.includes(t.id));
  const text = (n) => n.content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const listItem = (n) => ({ id: n.id, title: n.title, excerpt: text(n).slice(0, 240), isPinned: n.isPinned, isArchived: n.isArchived, deletedAt: n.deletedAt, folderId: n.folderId, folder: folderOf(n), tags: tagsOf(n), attachmentCount: 0, createdAt: n.createdAt, updatedAt: n.updatedAt });
  const detail = (n) => ({ ...listItem(n), content: n.content, revision: n.revision, attachments: [] });
  const find = (url) => db.notes.find((n) => n.id === url.split('/')[2]);
  const notFound = { status: 404, data: { error: 'Note not found' } };

  const routes = {
    ...emptyWorkspace,
    'GET /auth/me': () => ({ data: { user: USER } }),
    'GET /folders': () => ({ data: { folders: db.folders.map((f) => ({ ...f, noteCount: db.notes.filter((n) => n.folderId === f.id && !n.deletedAt).length })) } }),
    'POST /folders': ({ body }) => {
      if (db.folders.some((f) => f.name.toLowerCase() === body.name.toLowerCase())) return { status: 409, data: { error: 'That name is already in use' } };
      const folder = { id: id(), name: body.name, color: body.color || 'amber' };
      db.folders.push(folder);
      return { status: 201, data: { folder } };
    },
    'GET /tags': () => ({ data: { tags: db.tags.map((t) => ({ ...t, noteCount: db.notes.filter((n) => n.tagIds.includes(t.id) && !n.deletedAt).length })) } }),
    'POST /tags': ({ body }) => { const tag = { id: id(), name: body.name }; db.tags.push(tag); return { status: 201, data: { tag } }; },
    'GET /dashboard': () => {
      const active = db.notes.filter((n) => !n.deletedAt && !n.isArchived);
      return { data: { stats: { notes: active.length, folders: db.folders.length, tags: db.tags.length, pinned: active.filter((n) => n.isPinned).length, archived: db.notes.filter((n) => n.isArchived && !n.deletedAt).length, trash: db.notes.filter((n) => n.deletedAt).length }, recent: active.map(listItem), pinned: active.filter((n) => n.isPinned).map(listItem) } };
    },
    'GET /notes': ({ params = {} }) => {
      let list = db.notes.filter((n) => (params.view === 'trash' ? n.deletedAt : !n.deletedAt && (params.view === 'archived' ? n.isArchived : !n.isArchived)));
      if (params.view === 'pinned') list = list.filter((n) => n.isPinned);
      if (params.folderId) list = list.filter((n) => n.folderId === params.folderId);
      if (params.tagId) list = list.filter((n) => n.tagIds.includes(params.tagId));
      if (params.q) {
        const q = params.q.toLowerCase();
        list = list.filter((n) => n.title.toLowerCase().includes(q) || text(n).toLowerCase().includes(q) || tagsOf(n).some((t) => t.name.toLowerCase().includes(q)));
      }
      return { data: { notes: list.map(listItem), hasMore: false } };
    },
    'POST /notes': ({ body }) => { const note = { ...blankNote(), ...body, tagIds: body?.tagIds || [] }; db.notes.unshift(note); return { status: 201, data: { note: detail(note) } }; },
    'GET /notes/:id': ({ url }) => { const n = find(url); return n ? { data: { note: detail(n) } } : notFound; },
    'GET /notes/:id/versions': () => ({ data: { versions: [] } }),
    'PATCH /notes/:id': ({ url, body }) => {
      const n = find(url);
      if (!n) return notFound;
      if (body.baseRevision !== undefined && body.baseRevision !== n.revision) return { status: 409, data: { error: 'This note was changed elsewhere' } };
      const { baseRevision, ...changes } = body;
      if ('title' in changes || 'content' in changes) n.revision += 1;
      Object.assign(n, changes, { updatedAt: now() });
      return { data: { note: detail(n) } };
    },
    'DELETE /notes/:id': ({ url }) => { const n = find(url); if (!n) return notFound; n.deletedAt = now(); return { status: 204, data: '' }; },
    'POST /notes/:id/restore': ({ url }) => { const n = find(url); if (!n) return notFound; n.deletedAt = null; return { data: { note: detail(n) } }; },
    'DELETE /notes/:id/permanent': ({ url }) => { db.notes = db.notes.filter((n) => n.id !== url.split('/')[2]); return { status: 204, data: '' }; },
  };
  return { db, routes };
}

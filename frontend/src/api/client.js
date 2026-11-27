import axios from 'axios';

export const api = axios.create({ baseURL: '/api', withCredentials: true });

// Any 401 outside the auth endpoints means the session is gone.
api.interceptors.response.use(
  (res) => res,
  (err) => {
    const url = err.config?.url || '';
    if (err.response?.status === 401 && !url.startsWith('/auth/')) {
      window.dispatchEvent(new Event('ns:unauthorized'));
    }
    return Promise.reject(err);
  },
);

export const errorMessage = (err, fallback = 'Something went wrong') =>
  // A response without our JSON error comes from a proxy or crash: its status text means nothing to users.
  err?.response?.data?.error || (err?.response ? fallback : err?.request ? 'Cannot reach the server' : fallback);

export const attachmentUrl = (id, download = false) => `/api/attachments/${id}/file${download ? '?download=1' : ''}`;

// The server's per-field detail for a validation failure, if any: { field, message }.
export const fieldError = (err) => err?.response?.data?.details?.[0];

export const accountApi = {
  updateProfile: (data) => api.patch('/account/profile', data).then((r) => r.data.user),
  updatePreferences: (data) => api.patch('/account/preferences', data).then((r) => r.data.user),
  changePassword: (data) => api.post('/account/password', data),
  deleteAccount: (data) => api.delete('/account', { data }),
  exportSummary: () => api.get('/account/export/summary').then((r) => r.data.summary),
  exportUrl: '/api/account/export',
};

export const notesApi = {
  list: (params) => api.get('/notes', { params }).then((r) => r.data), // { notes, hasMore }
  get: (id) => api.get(`/notes/${id}`).then((r) => r.data.note),
  create: (data = {}) => api.post('/notes', data).then((r) => r.data.note),
  update: (id, data) => api.patch(`/notes/${id}`, data).then((r) => r.data.note),
  trash: (id) => api.delete(`/notes/${id}`),
  restore: (id) => api.post(`/notes/${id}/restore`),
  destroy: (id) => api.delete(`/notes/${id}/permanent`),
  emptyTrash: () => api.delete('/notes/trash').then((r) => r.data.count),
  // The file goes straight to storage through a one-time upload URL (serverless request bodies are
  // limited to 4.5 MB), then the API checks what arrived and records it.
  upload: async (id, file, onProgress) => {
    const { upload, token } = (await api.post(`/notes/${id}/attachments/uploads`, { name: file.name, type: file.type, size: file.size })).data;
    try {
      await axios.request({
        method: upload.method,
        url: upload.url,
        data: file,
        headers: upload.headers,
        onUploadProgress: (e) => onProgress?.(e.total ? Math.round((e.loaded / e.total) * 100) : 0),
      });
    } catch (err) {
      // Storage's own error text isn't written for users; say what happened in our words.
      const status = err.response?.status;
      const message = !err.response ? 'Cannot reach the file storage' : status === 413 ? 'File is too large (max 10 MB)' : 'Upload failed, please try again';
      throw Object.assign(new Error(message), { response: { status, data: { error: message } } });
    }
    return (await api.post(`/notes/${id}/attachments/uploads/complete`, { token })).data.attachment;
  },
  deleteAttachment: (id) => api.delete(`/attachments/${id}`),
};

export const versionsApi = {
  list: (noteId) => api.get(`/notes/${noteId}/versions`).then((r) => r.data.versions),
  get: (noteId, versionId) => api.get(`/notes/${noteId}/versions/${versionId}`).then((r) => r.data.version),
  restore: (noteId, versionId, baseRevision) =>
    api.post(`/notes/${noteId}/versions/${versionId}/restore`, { baseRevision }).then((r) => r.data.note),
};

export const foldersApi = {
  list: () => api.get('/folders').then((r) => r.data.folders),
  create: (data) => api.post('/folders', data).then((r) => r.data.folder),
  update: (id, data) => api.patch(`/folders/${id}`, data).then((r) => r.data.folder),
  remove: (id) => api.delete(`/folders/${id}`),
};

export const tagsApi = {
  list: () => api.get('/tags').then((r) => r.data.tags),
  create: (name) => api.post('/tags', { name }).then((r) => r.data.tag),
  update: (id, name) => api.patch(`/tags/${id}`, { name }).then((r) => r.data.tag),
  remove: (id) => api.delete(`/tags/${id}`),
};

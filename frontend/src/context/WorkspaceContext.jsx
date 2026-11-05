import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { foldersApi, tagsApi } from '../api/client';

const WorkspaceContext = createContext(null);

// Folders and tags are shared by the sidebar, note editor and lists.
export function WorkspaceProvider({ children }) {
  const [folders, setFolders] = useState([]);
  const [tags, setTags] = useState([]);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    const [f, t] = await Promise.all([foldersApi.list(), tagsApi.list()]);
    setFolders(f);
    setTags(t);
    setLoaded(true);
  }, []);

  useEffect(() => { refresh().catch(() => setLoaded(true)); }, [refresh]);

  return (
    <WorkspaceContext.Provider value={{ folders, tags, loaded, refresh, setTags }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export const useWorkspace = () => useContext(WorkspaceContext);

import { createContext, useContext } from 'react';

// Shell actions available to any page: { collapsed, toggleCollapsed, openDrawer, openPalette,
// openShortcuts, focusMode, setFocusMode }.
export const LayoutContext = createContext(null);
export const useLayout = () => useContext(LayoutContext);

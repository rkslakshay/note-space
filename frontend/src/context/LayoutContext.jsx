import { createContext, useContext } from 'react';

// Shell actions available to any page: { collapsed, toggleCollapsed, openDrawer, openPalette }.
export const LayoutContext = createContext(null);
export const useLayout = () => useContext(LayoutContext);

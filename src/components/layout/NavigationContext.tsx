import { createContext, useContext } from 'react';

export interface NavigationActions {
  isHome: boolean;
  canGoBack: boolean;
  sidebarCollapsed: boolean;
  mobileMenuOpen: boolean;
  goBack: () => void;
  goHome: () => void;
  toggleSidebar: () => void;
}

export const NavigationContext = createContext<NavigationActions | null>(null);

export function useNavigationActions(): NavigationActions {
  const actions = useContext(NavigationContext);
  if (!actions) throw new Error('NavigationActions ausentes no aplicativo.');
  return actions;
}

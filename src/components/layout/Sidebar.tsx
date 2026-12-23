import { Activity, ArrowLeftRight, Clock3, FileArchive, FileText, LayoutDashboard, ScanLine, Settings as SettingsIcon } from 'lucide-react';

type Page = 'dashboard' | 'process' | 'batch' | 'scanner' | 'library' | 'history' | 'settings';
interface SidebarProps {
  page: Page;
  onNavigate: (page: Page) => void;
  collapsed: boolean;
  mobileOpen: boolean;
  onClose: () => void;
}

export function Sidebar({ page, onNavigate, collapsed, mobileOpen, onClose }: SidebarProps) {
  const items = [
    { label: 'Visão geral', icon: LayoutDashboard, page: 'dashboard' as const },
    { label: 'Novo documento', icon: ArrowLeftRight, page: 'process' as const },
    { label: 'Documentos em lote', icon: FileArchive, page: 'batch' as const },
    { label: 'Biblioteca de Modelos', icon: FileText, page: 'library' as const },
    { label: 'Histórico', icon: Clock3, page: 'history' as const },
    { label: 'Digitalizador', icon: ScanLine, page: 'scanner' as const },
    { label: 'Configurações', icon: SettingsIcon, page: 'settings' as const },
  ];
  const select = (target: Page) => {
    onNavigate(target);
    onClose();
  };
  return <aside className={`sidebar ${collapsed ? 'is-collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
    <div className="sidebar-brand-row"><div className="brand" title="DOC.OS"><div className="brand-mark"><Activity size={18} /></div><span>DOC<span className="brand-dot">.</span>OS</span></div></div>
    <div className="nav-label">ESPAÇO DE TRABALHO</div>
    <nav>{items.map(({ label, icon: Icon, page: itemPage }) => <button key={itemPage} title={label} aria-label={label} className={`nav-item ${page === itemPage ? 'active' : ''}`} onClick={() => select(itemPage)}><Icon size={18} /><span className="nav-item-label">{label}</span></button>)}</nav>
    <div className="sidebar-footer"><span className="privacy-dot" /><span className="sidebar-footer-label">Processamento local ativo</span></div>
  </aside>;
}

import { Activity, ArrowLeftRight, Clock3, FileArchive, FileText, LayoutDashboard, ScanLine, Settings as SettingsIcon } from 'lucide-react';

interface SidebarProps { page: 'dashboard' | 'process' | 'batch' | 'scanner' | 'library' | 'history' | 'settings'; onNavigate: (page: 'dashboard' | 'process' | 'batch' | 'scanner' | 'library' | 'history' | 'settings') => void }
export function Sidebar({ page, onNavigate }: SidebarProps) {
  const items = [
    { label: 'Dashboard', icon: LayoutDashboard, page: 'dashboard' as const },
    { label: 'Novo Processamento', icon: ArrowLeftRight, page: 'process' as const },
    { label: 'Processamento em Lote', icon: FileArchive, page: 'batch' as const },
  ];
  return <aside className="sidebar">
    <div className="brand"><div className="brand-mark"><Activity size={18} /></div><span>DOC<span className="brand-dot">.</span>OS</span></div>
    <div className="nav-label">ESPAÇO DE TRABALHO</div>
    <nav>{items.map(({ label, icon: Icon, page: itemPage }) => <button key={label} className={`nav-item ${page === itemPage ? 'active' : ''}`} onClick={() => onNavigate(itemPage)}><Icon size={17} />{label}</button>)}
      <button className={`nav-item ${page === 'library' ? 'active' : ''}`} onClick={() => onNavigate('library')}><FileText size={17} /><span>Biblioteca de Modelos</span></button>
      <button className={`nav-item ${page === 'history' ? 'active' : ''}`} onClick={() => onNavigate('history')}><Clock3 size={17} /><span>Histórico</span></button>
      <button className={`nav-item ${page === 'scanner' ? 'active' : ''}`} onClick={() => onNavigate('scanner')}><ScanLine size={17} /><span>Digitalizador</span></button>
      <button className={`nav-item ${page === 'settings' ? 'active' : ''}`} onClick={() => onNavigate('settings')}><SettingsIcon size={17} /><span>Configurações</span></button>
    </nav>
    <div className="sidebar-footer"><span className="privacy-dot" />Processamento local ativo</div>
  </aside>;
}

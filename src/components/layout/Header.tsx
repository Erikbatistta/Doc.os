import { ArrowLeft, House, Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { useNavigationActions } from './NavigationContext';

interface HeaderProps { title: string; description: string }

export function Header({ title, description }: HeaderProps) {
  const { isHome, canGoBack, sidebarCollapsed, mobileMenuOpen, goBack, goHome, toggleSidebar } = useNavigationActions();
  const displayTitle = title === 'Novo processamento' || title === 'Processamento individual' ? 'Novo documento' : title === 'Processamento em Lote' ? 'Documentos em lote' : title;
  return <header className="page-header">
    <div className="page-header-main">
      <nav className="header-toolbar" aria-label="Navegação da página">
        <button className="toolbar-button toolbar-sidebar-button" onClick={toggleSidebar} aria-label={mobileMenuOpen ? 'Fechar menu lateral' : sidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'} title={mobileMenuOpen ? 'Fechar menu lateral' : sidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}>
          <span className="toolbar-icon-desktop">{sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</span>
          <span className="toolbar-icon-mobile">{mobileMenuOpen ? <X size={17} /> : <Menu size={17} />}</span>
          <span className="toolbar-button-label">Menu</span>
        </button>
        <span className="toolbar-separator" aria-hidden="true" />
        <button className="toolbar-button" onClick={goBack} disabled={!canGoBack} title="Voltar à página anterior">
          <ArrowLeft size={17} /><span className="toolbar-button-label">Voltar</span>
        </button>
        <button className={`toolbar-button ${isHome ? 'is-current' : ''}`} onClick={goHome} disabled={isHome} aria-current={isHome ? 'page' : undefined} title={isHome ? 'Você está na Visão Geral' : 'Ir para a Visão Geral'}>
          <House size={17} /><span className="toolbar-button-label">Início</span>
        </button>
      </nav>
      <div className="header-title">
        <div className="eyebrow">DOC.OS / WORKSPACE</div>
        <h1>{displayTitle}</h1>
        <p>{description}</p>
      </div>
    </div>
    <div className="local-badge"><span className="privacy-dot" /> LOCAL-FIRST</div>
  </header>;
}

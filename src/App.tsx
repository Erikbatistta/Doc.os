import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import { Activity, FileArchive, House, ScanLine } from 'lucide-react';
import { Sidebar } from './components/layout/Sidebar';
import { NavigationContext } from './components/layout/NavigationContext';

const Dashboard = lazy(() => import('./pages/Dashboard').then((module) => ({ default: module.Dashboard })));
const NewProcess = lazy(() => import('./pages/NewProcess').then((module) => ({ default: module.NewProcess })));
const Library = lazy(() => import('./pages/Library').then((module) => ({ default: module.Library })));
const History = lazy(() => import('./pages/History').then((module) => ({ default: module.History })));
const BatchProcess = lazy(() => import('./pages/BatchProcess').then((module) => ({ default: module.BatchProcess })));
const Scanner = lazy(() => import('./pages/Scanner').then((module) => ({ default: module.Scanner })));
const Settings = lazy(() => import('./pages/Settings').then((module) => ({ default: module.Settings })));

type Page = 'dashboard' | 'process' | 'batch' | 'scanner' | 'library' | 'history' | 'settings';

export default function App() {
  const [page, setPage] = useState<Page>('dashboard');
  const [visitedPages, setVisitedPages] = useState<Page[]>(['dashboard']);
  const pageRef = useRef<Page>('dashboard');
  const previousPages = useRef<Page[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scannerFile, setScannerFile] = useState<File | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState<{ file: File; mappingId?: string; requestId: number } | null>(null);

  const navigate = useCallback((nextPage: Page) => {
    if (pageRef.current !== nextPage) previousPages.current.push(pageRef.current);
    pageRef.current = nextPage;
    setPage(nextPage);
    setVisitedPages((visited) => {
      const retained = nextPage === 'scanner' ? visited : visited.filter((visitedPage) => visitedPage !== 'scanner');
      return retained.includes(nextPage) ? retained : [...retained, nextPage];
    });
    setMobileMenuOpen(false);
  }, []);
  const navigateFromSidebar = useCallback((nextPage: Page) => {
    navigate(nextPage);
    setSidebarCollapsed(true);
  }, [navigate]);
  const goHome = useCallback(() => navigate('dashboard'), [navigate]);
  const goBack = useCallback(() => {
    const previous = previousPages.current.pop() ?? 'dashboard';
    pageRef.current = previous;
    setPage(previous);
  }, []);
  const toggleSidebar = useCallback(() => {
    if (window.matchMedia('(max-width: 767px)').matches) {
      setSidebarCollapsed(false);
      setMobileMenuOpen((open) => !open);
    } else {
      setSidebarCollapsed((collapsed) => !collapsed);
    }
  }, []);

  return <NavigationContext.Provider value={{ isHome: page === 'dashboard', canGoBack: page !== 'dashboard' || previousPages.current.length > 0, sidebarCollapsed, mobileMenuOpen, goBack, goHome, toggleSidebar }}>
    <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {mobileMenuOpen && <button className="sidebar-overlay" aria-label="Fechar menu" onClick={() => setMobileMenuOpen(false)} />}
      <Sidebar page={page} onNavigate={navigateFromSidebar} collapsed={sidebarCollapsed} mobileOpen={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} />
      <main className="main-content"><Suspense fallback={<div className="page-loading">Carregando módulo local...</div>}>
        {visitedPages.map((visitedPage) => <div key={visitedPage} className="page-container" hidden={page !== visitedPage}>
          {visitedPage === 'dashboard' ? <Dashboard onStart={() => navigate('process')} onBatch={() => navigate('batch')} />
            : visitedPage === 'library' ? <Library onUseTemplate={(file, mappingId, mode) => { setSelectedTemplate({ file, mappingId, requestId: Date.now() }); navigate(mode); }} />
              : visitedPage === 'history' ? <History />
                : visitedPage === 'batch' ? <BatchProcess initialTemplate={selectedTemplate} />
                  : visitedPage === 'scanner' ? <Scanner onUseText={(file) => { setScannerFile(file); navigate('process'); }} />
                    : visitedPage === 'settings' ? <Settings />
                      : <NewProcess initialSourceFile={scannerFile} initialTemplate={selectedTemplate} />}
        </div>)}
      </Suspense></main>
      <nav className="mobile-quick-bar" aria-label="Acesso rápido">
        <button className={page === 'dashboard' ? 'active' : ''} aria-current={page === 'dashboard' ? 'page' : undefined} onClick={() => navigate('dashboard')} title="Início"><House size={18} /><span>Início</span></button>
        <button className={page === 'process' ? 'active' : ''} aria-current={page === 'process' ? 'page' : undefined} onClick={() => navigate('process')} title="Novo documento"><Activity size={18} /><span>Novo documento</span></button>
        <button className={page === 'batch' ? 'active' : ''} aria-current={page === 'batch' ? 'page' : undefined} onClick={() => navigate('batch')} title="Documentos em lote"><FileArchive size={18} /><span>Lote</span></button>
        <button className={page === 'scanner' ? 'active' : ''} aria-current={page === 'scanner' ? 'page' : undefined} onClick={() => navigate('scanner')} title="Digitalizador"><ScanLine size={18} /><span>Digitalizador</span></button>
      </nav>
    </div>
  </NavigationContext.Provider>;
}

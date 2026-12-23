import { lazy, Suspense, useState } from 'react';
import { Sidebar } from './components/layout/Sidebar';
const Dashboard = lazy(() => import('./pages/Dashboard').then((module) => ({ default: module.Dashboard })));
const NewProcess = lazy(() => import('./pages/NewProcess').then((module) => ({ default: module.NewProcess })));
const Library = lazy(() => import('./pages/Library').then((module) => ({ default: module.Library })));
const History = lazy(() => import('./pages/History').then((module) => ({ default: module.History })));
const BatchProcess = lazy(() => import('./pages/BatchProcess').then((module) => ({ default: module.BatchProcess })));
const Scanner = lazy(() => import('./pages/Scanner').then((module) => ({ default: module.Scanner })));
const Settings = lazy(() => import('./pages/Settings').then((module) => ({ default: module.Settings })));

export default function App() {
  const [page, setPage] = useState<'dashboard' | 'process' | 'batch' | 'scanner' | 'library' | 'history' | 'settings'>('dashboard');
  const [scannerFile, setScannerFile] = useState<File | null>(null);
  return <div className="app-shell"><Sidebar page={page} onNavigate={setPage} /><main className="main-content"><Suspense fallback={<div className="page-loading">Carregando módulo local...</div>}>{page === 'dashboard' ? <Dashboard onStart={() => setPage('process')} onBatch={() => setPage('batch')} /> : page === 'library' ? <Library /> : page === 'history' ? <History /> : page === 'batch' ? <BatchProcess /> : page === 'scanner' ? <Scanner onUseText={(file) => { setScannerFile(file); setPage('process'); }} /> : page === 'settings' ? <Settings /> : <NewProcess initialSourceFile={scannerFile} />}</Suspense></main></div>;
}

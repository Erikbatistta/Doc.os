import { ArrowRight, FileSpreadsheet, LockKeyhole, ScanSearch } from 'lucide-react';
import { Header } from '../components/layout/Header';
interface DashboardProps { onStart: () => void; onBatch: () => void }
export function Dashboard({ onStart, onBatch }: DashboardProps) {
  return <><Header title="Visão geral" description="Seu espaço de trabalho para automação documental." />
    <section className="welcome-card"><div className="welcome-copy"><div className="eyebrow cyan">PLATAFORMA DE AUTOMAÇÃO DOCUMENTAL</div><h2>Documentos precisos.<br /><span>Fluxos sob seu controle.</span></h2><p>Conecte dados de planilhas a documentos com um fluxo transparente e seguro, executado localmente.</p><button className="primary-button" onClick={onStart}>Iniciar processamento <ArrowRight size={16} /></button></div><div className="hero-graphic"><div className="graphic-sheet"><FileSpreadsheet size={22} /><div className="graphic-lines"><i /><i /><i /></div></div><div className="graphic-link" /><div className="graphic-doc"><ScanSearch size={22} /><div className="graphic-lines"><i /><i /><i /></div></div><div className="graphic-shield"><LockKeyhole size={16} /></div></div></section>
    <div className="section-heading"><div><h3>Comece por aqui</h3><p>Importe seus arquivos para inspecionar os dados.</p></div></div>
    <button className="quick-card" onClick={onStart}><div className="quick-icon"><FileSpreadsheet size={19} /></div><div><strong>Novo processamento</strong><span>Analise uma planilha e um documento DOCX</span></div><ArrowRight size={17} className="quick-arrow" /></button>
    <button className="quick-card" onClick={onBatch}><div className="quick-icon"><FileSpreadsheet size={19} /></div><div><strong>Processamento em lote</strong><span>Gere e audite documentos para várias linhas da planilha</span></div><ArrowRight size={17} className="quick-arrow" /></button>
    <div className="privacy-note"><LockKeyhole size={16} /><span><strong>Seus arquivos permanecem no dispositivo.</strong> Nesta fase, a leitura acontece na memória do navegador.</span></div>
  </>;
}

import { useEffect, useState } from 'react';
import { Clock3, Trash2 } from 'lucide-react';
import { Header } from '../components/layout/Header';
import { historyStorage } from '../core/storage/historyStorage';
import { HistoryEntry } from '../core/types';

export function History() {
  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { setItems(historyStorage.list()); }, []);
  function clear() {
    if (!items.length || !window.confirm('Limpar todo o histórico local?')) return;
    try { historyStorage.clear(); setItems([]); setError(''); }
    catch { setError('Não foi possível limpar o histórico local.'); }
  }
  return <><Header title="Histórico" description="Execuções recentes. Este histórico guarda metadados, não os valores das linhas processadas." />
    {error && <div className="error-box">{error}</div>}
    <div className="history-toolbar"><span>{items.length} execuções registradas neste navegador</span><button className="secondary-button" disabled={!items.length} onClick={clear}><Trash2 size={14} />Limpar histórico</button></div>
    {!items.length ? <div className="library-empty"><div className="quick-icon"><Clock3 size={19} /></div><h3>Sem execuções registradas</h3><p>As auditorias processadas aparecerão aqui.</p></div> : <div className="history-list">{items.map((item) => <article className="history-card" key={item.id}><div className="history-icon"><Clock3 size={17} /></div><div className="history-copy"><strong>{item.templateName}</strong><span>Planilha: {item.spreadsheetName}</span><small>{new Date(item.executedAt).toLocaleString('pt-BR')}</small></div><div className="history-counts"><span><b>{item.totalFilled}</b> preenchidos</span><span><b>{item.totalPending}</b> pendentes</span></div><span className="history-format">{item.formatExported}</span></article>)}</div>}
  </>;
}

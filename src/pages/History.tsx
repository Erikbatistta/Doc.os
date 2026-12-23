import { useEffect, useState } from 'react';
import { CheckCircle2, Clock3, Download, Eye, FileText, Trash2 } from 'lucide-react';
import { Header } from '../components/layout/Header';
import { DocumentPreview } from '../components/DocumentPreview';
import { visibleRtf } from '../core/readers/textTemplateReader';
import { historyStorage } from '../core/storage/historyStorage';
import { localArchiveStorage, StoredHistoryArtifact } from '../core/storage/localArchiveStorage';
import { HistoryEntry } from '../core/types';

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a'); link.href = url; link.download = fileName; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function History() {
  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [artifacts, setArtifacts] = useState<StoredHistoryArtifact[]>([]);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<StoredHistoryArtifact | null>(null);
  const [busy, setBusy] = useState(false);
  const [textPreview, setTextPreview] = useState('');

  useEffect(() => {
    let active = true;
    setTextPreview('');
    if (selected?.kind === 'document' && !selected.fileName.toLowerCase().endsWith('.docx')) {
      void selected.blob.arrayBuffer().then((buffer) => {
        const text = new TextDecoder(selected.fileName.toLowerCase().endsWith('.rtf') ? 'windows-1252' : 'utf-8').decode(buffer);
        if (active) setTextPreview(selected.fileName.toLowerCase().endsWith('.rtf') ? visibleRtf(text) : text);
      }).catch(() => { if (active) setTextPreview('Não foi possível ler a prévia deste arquivo salvo.'); });
    }
    return () => { active = false; };
  }, [selected]);

  async function refresh() {
    try { setItems(historyStorage.list()); setArtifacts(await localArchiveStorage.listHistoryArtifacts()); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível carregar o histórico local.'); }
  }
  useEffect(() => { void refresh(); }, []);

  async function removeEntry(item: HistoryEntry) {
    if (!window.confirm(`Excluir o registro “${item.templateName}” e os arquivos que foram salvos voluntariamente neste histórico? Arquivos já baixados no dispositivo não serão removidos.`)) return;
    setBusy(true);
    try { await localArchiveStorage.deleteHistoryArtifacts(item.id); historyStorage.delete(item.id); if (selected?.historyId === item.id) setSelected(null); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível excluir o registro salvo.'); }
    finally { setBusy(false); }
  }
  async function removeArtifact(item: StoredHistoryArtifact) {
    if (!window.confirm(`Excluir “${item.fileName}” do armazenamento local do DOC.OS? O download que já está no dispositivo não será removido.`)) return;
    try { await localArchiveStorage.deleteHistoryArtifact(item.id); if (selected?.id === item.id) setSelected(null); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível excluir o documento salvo.'); }
  }
  async function clearHistory() {
    if (!items.length || !window.confirm('Excluir todos os metadados do histórico e os documentos/relatórios voluntariamente salvos nele? Arquivos baixados no dispositivo permanecerão intactos.')) return;
    setBusy(true);
    try { await localArchiveStorage.clearHistoryArtifacts(); historyStorage.clear(); setSelected(null); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível limpar o histórico local.'); }
    finally { setBusy(false); }
  }

  return <><Header title="Histórico" description="Consulte execuções e diferencie registros de metadados dos arquivos guardados voluntariamente neste dispositivo." />
    {error && <div className="error-box" role="alert">{error}</div>}
    <div className="history-toolbar"><span>{items.length} execução(ões) registradas neste navegador</span><button className="secondary-button" disabled={!items.length || busy} onClick={() => void clearHistory()}><Trash2 size={14} />Limpar histórico</button></div>
    {!items.length ? <div className="library-empty"><div className="quick-icon"><Clock3 size={19} /></div><h3>Sem execuções registradas</h3><p>Processamentos individuais e em lote aparecerão aqui.</p></div> : <div className="history-list">{items.map((item) => {
      const saved = artifacts.filter((artifact) => artifact.historyId === item.id);
      return <article className="history-card history-card-expanded" key={item.id}><div className="history-icon"><Clock3 size={17} /></div><div className="history-copy"><strong>{item.templateName}</strong><span>Origem: {item.spreadsheetName}</span><small>{new Date(item.executedAt).toLocaleString('pt-BR')}</small></div><div className="history-counts"><span><b>{item.totalFilled}</b> preenchidos</span><span><b>{item.totalPending}</b> pendentes</span></div><span className="history-format">{item.formatExported}</span><span className={`history-save-status ${saved.length ? 'saved' : ''}`}>{saved.length ? <><CheckCircle2 size={14} />Arquivo salvo localmente</> : 'Somente metadados'}</span><button className="icon-button danger" title="Excluir registro e arquivo salvo associado" disabled={busy} onClick={() => void removeEntry(item)}><Trash2 size={16} /></button>{saved.map((artifact) => <div className="saved-artifact-row" key={artifact.id}><FileText size={15} /><strong>{artifact.fileName}</strong><span>{(artifact.size / 1024).toFixed(1)} KB</span>{artifact.kind === 'document' && <button className="secondary-button" onClick={() => setSelected(artifact)}><Eye size={14} />Visualizar</button>}<button className="secondary-button" onClick={() => download(artifact.blob, artifact.fileName)}><Download size={14} />Baixar novamente</button>{artifact.auditReportText && <button className="secondary-button" onClick={() => download(new Blob([artifact.auditReportText!], { type: 'text/plain;charset=utf-8' }), `${artifact.fileName.replace(/\.[^.]+$/, '')}_auditoria.txt`)}><FileText size={14} />Auditoria</button>}<button className="icon-button danger" title="Excluir arquivo salvo" onClick={() => void removeArtifact(artifact)}><Trash2 size={15} /></button></div>)}</article>;
    })}</div>}
    {selected && <section className="history-preview"><div><h3>{selected.fileName}</h3><button className="secondary-button" onClick={() => setSelected(null)}>Fechar prévia</button></div>{selected.fileName.toLowerCase().endsWith('.docx') ? <DocumentPreview blob={selected.blob} onReady={() => undefined} /> : <pre>{textPreview}</pre>}{selected.auditReportText && <details><summary>Relatório de auditoria salvo</summary><pre>{selected.auditReportText}</pre></details>}</section>}
  </>;
}

import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Clock3, Download, Eye, FileText, Trash2 } from 'lucide-react';
import { Header } from '../components/layout/Header';
import { DocumentPreview } from '../components/DocumentPreview';
import { visibleRtf } from '../core/readers/textTemplateReader';
import { historyStorage } from '../core/storage/historyStorage';
import { localArchiveStorage, StoredHistoryArtifact } from '../core/storage/localArchiveStorage';
import { HistoryEntry } from '../core/types';
import { historyArtifactAvailability, historyRecordStatus, paginateHistoryEntries } from '../core/engine/historyPagination';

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
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const pageData = useMemo(() => paginateHistoryEntries(items, page, 10), [items, page]);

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
  useEffect(() => { if (page > pageData.totalPages) setPage(pageData.totalPages); }, [page, pageData.totalPages]);

  async function removeEntry(item: HistoryEntry) {
    if (!window.confirm(`Excluir o registro “${item.templateName}” e os arquivos salvos voluntariamente neste histórico? Arquivos já baixados no dispositivo não serão removidos.`)) return;
    setBusy(true);
    try { await localArchiveStorage.deleteHistoryArtifacts(item.id); historyStorage.delete(item.id); if (selected?.historyId === item.id) setSelected(null); setExpanded((current) => { const next = new Set(current); next.delete(item.id); return next; }); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível excluir o registro salvo.'); }
    finally { setBusy(false); }
  }
  async function removeArtifact(item: StoredHistoryArtifact) {
    if (!window.confirm(`Excluir “${item.fileName}” do armazenamento local do DOC.OS? O download que já está no dispositivo não será removido.`)) return;
    try { await localArchiveStorage.deleteHistoryArtifact(item.id); if (selected?.id === item.id) setSelected(null); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível excluir o documento salvo.'); }
  }
  async function clearHistory() {
    if (!items.length || !window.confirm('Excluir todos os metadados do histórico e os documentos/relatórios salvos voluntariamente nele? Arquivos baixados no dispositivo permanecerão intactos.')) return;
    setBusy(true);
    try { await localArchiveStorage.clearHistoryArtifacts(); historyStorage.clear(); setSelected(null); setExpanded(new Set()); setPage(1); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível limpar o histórico local.'); }
    finally { setBusy(false); }
  }
  function toggleDetails(id: string) {
    setExpanded((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  return <><Header title="Histórico" description="Consulte execuções e recupere os arquivos guardados voluntariamente neste dispositivo." />
    {error && <div className="error-box" role="alert">{error}</div>}
    <div className="history-toolbar"><span>{items.length} execução(ões) registradas neste navegador</span><button className="secondary-button" disabled={!items.length || busy} onClick={() => void clearHistory()}><Trash2 size={16} />Limpar histórico</button></div>
    {!items.length ? <div className="library-empty"><div className="quick-icon"><Clock3 size={19} /></div><h3>Sem execuções registradas</h3><p>Processamentos individuais e em lote aparecerão aqui.</p></div> : <>
      <div className="history-list">{pageData.items.map((item) => {
        const saved = artifacts.filter((artifact) => artifact.historyId === item.id);
        const availability = historyArtifactAvailability(saved);
        const documents = saved.filter((artifact) => artifact.kind === 'document');
        const displayName = documents[0]?.fileName ?? item.templateName;
        const isExpanded = expanded.has(item.id);
        return <article className="history-card history-card-expanded" key={item.id}>
          <div className="history-icon"><Clock3 size={19} /></div>
          <div className="history-copy"><strong title={displayName}>{displayName}</strong><span>Origem: {item.spreadsheetName}</span><small>{new Date(item.executedAt).toLocaleString('pt-BR')}</small></div>
          <div className="history-counts"><span><b>{item.totalFilled}</b> preenchidos</span><span><b>{item.totalPending}</b> pendentes</span></div>
          <span className="history-format">{item.formatExported}</span>
          <span className={`history-save-status ${availability.hasSavedFile ? 'saved' : ''}`}>{availability.hasSavedFile ? <><CheckCircle2 size={16} />Arquivo salvo localmente</> : 'Somente metadados'}</span>
          <div className="history-card-actions"><button className="secondary-button" aria-expanded={isExpanded} onClick={() => toggleDetails(item.id)}>{isExpanded ? 'Fechar detalhes' : 'Detalhes'}</button><button className="icon-button danger" title="Excluir registro e arquivos locais associados" disabled={busy} onClick={() => void removeEntry(item)}><Trash2 size={17} /></button></div>
          {isExpanded && <section className="history-details" aria-label={`Detalhes de ${displayName}`}>
            <dl><div><dt>Documento</dt><dd>{displayName}</dd></div><div><dt>Arquivo de origem</dt><dd>{item.spreadsheetName}</dd></div><div><dt>Data e horário</dt><dd>{new Date(item.executedAt).toLocaleString('pt-BR')}</dd></div><div><dt>Campos preenchidos</dt><dd>{item.totalFilled}</dd></div><div><dt>Pendências registradas</dt><dd>{item.totalPending}</dd></div><div><dt>Formatos registrados</dt><dd>{item.formatExported}</dd></div><div><dt>Status registrado</dt><dd>{historyRecordStatus(item)}</dd></div></dl>
            {saved.length ? <div className="history-artifacts">{saved.map((artifact) => <div className="saved-artifact-row" key={artifact.id}><FileText size={17} /><strong>{artifact.fileName}</strong><span>{(artifact.size / 1024).toFixed(1)} KB · {new Date(artifact.createdAt).toLocaleString('pt-BR')}</span>{artifact.kind === 'document' && <button className="secondary-button" onClick={() => setSelected(artifact)}><Eye size={16} />Visualizar</button>}<button className="secondary-button" onClick={() => download(artifact.blob, artifact.fileName)}><Download size={16} />Baixar novamente</button>{artifact.auditReportText && <button className="secondary-button" onClick={() => download(new Blob([artifact.auditReportText!], { type: 'text/plain;charset=utf-8' }), `${artifact.fileName.replace(/\.[^.]+$/, '')}_auditoria.txt`)}><FileText size={16} />Auditoria</button>}<button className="icon-button danger" title="Excluir arquivo salvo" onClick={() => void removeArtifact(artifact)}><Trash2 size={16} /></button></div>)}</div> : <p className="history-metadata-note">O arquivo não foi salvo localmente. Este registro contém somente metadados e não pode ser visualizado ou baixado novamente.</p>}
          </section>}
        </article>;
      })}</div>
      <nav className="history-pagination" aria-label="Paginação do histórico"><span>Mostrando {pageData.first}–{pageData.last} de {pageData.total} registros</span><div><button className="secondary-button" aria-label="Página anterior" disabled={pageData.page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft size={17} />Anterior</button><div className="history-page-numbers">{Array.from({ length: pageData.totalPages }, (_, index) => index + 1).map((number) => <button key={number} className={number === pageData.page ? 'active' : ''} aria-current={number === pageData.page ? 'page' : undefined} onClick={() => setPage(number)}>{number}</button>)}</div><button className="secondary-button" aria-label="Próxima página" disabled={pageData.page >= pageData.totalPages} onClick={() => setPage((current) => Math.min(pageData.totalPages, current + 1))}>Próxima<ChevronRight size={17} /></button></div></nav>
    </>}
    {selected && <section className="history-preview"><div><h3>{selected.fileName}</h3><button className="secondary-button" onClick={() => setSelected(null)}>Fechar prévia</button></div>{selected.fileName.toLowerCase().endsWith('.docx') ? <DocumentPreview blob={selected.blob} onReady={() => undefined} /> : <pre>{textPreview}</pre>}{selected.auditReportText && <details><summary>Relatório de auditoria salvo</summary><pre>{selected.auditReportText}</pre></details>}</section>}
  </>;
}

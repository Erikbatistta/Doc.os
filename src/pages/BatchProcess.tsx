import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileArchive, FileText, LoaderCircle, LockKeyhole, Upload } from 'lucide-react';
import { InterpretationMapping, ParsedSpreadsheet, SavedMapping, StructuredDocument } from '../core/types';
import { readSourceFile } from '../core/readers/textSourceReader';
import { readTemplateFile } from '../core/readers/textTemplateReader';
import { visibleRtf } from '../core/readers/textTemplateReader';
import { confirmInterpretation, interpretAnchors } from '../core/mapper/fieldMapper';
import { BatchResult, buildBatchZip, processBatch } from '../core/engine/batchProcessor';
import { historyStorage } from '../core/storage/historyStorage';
import { mappingStorage } from '../core/storage/mappingStorage';
import { settingsStorage } from '../core/storage/settingsStorage';
import { DocumentPreview } from '../components/DocumentPreview';
import { Header } from '../components/layout/Header';

type LoadState<T> = { file: File; result: T } | { error: string } | null;
type ResultFilter = 'all' | 'ready' | 'needs_review';

export function BatchProcess() {
  const [spreadsheet, setSpreadsheet] = useState<LoadState<ParsedSpreadsheet>>(null);
  const [document, setDocument] = useState<LoadState<StructuredDocument>>(null);
  const [mappings, setMappings] = useState<InterpretationMapping[]>([]);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  const [identifierColumn, setIdentifierColumn] = useState('');
  const [pattern, setPattern] = useState(() => settingsStorage.get().fileNamePattern);
  const [saved, setSaved] = useState<SavedMapping[]>([]);
  const [loadedId, setLoadedId] = useState('');
  const [batch, setBatch] = useState<BatchResult | null>(null);
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [inspected, setInspected] = useState<number | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sheetRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setSaved(mappingStorage.list()); }, []);
  useEffect(() => {
    if (spreadsheet && 'result' in spreadsheet && document && 'result' in document) {
      setMappings(interpretAnchors(document.result.anchors, spreadsheet.result.sheets, { autoApprovalThreshold: settingsStorage.get().autoApprovalThreshold }));
      setSelectedSheet(spreadsheet.result.selectedSheet);
      setSelectedRows([]);
      const initial = spreadsheet.result.sheets.find((item) => item.name === spreadsheet.result.selectedSheet);
      setIdentifierColumn(initial?.columns[0]?.header ?? '');
    }
  }, [spreadsheet, document]);

  const sheet = spreadsheet && 'result' in spreadsheet ? spreadsheet.result : null;
  const doc = document && 'result' in document ? document.result : null;
  const activeSheet = sheet?.sheets.find((item) => item.name === selectedSheet) ?? null;
  const visibleItems = useMemo(() => (batch?.items ?? []).filter((item) => filter === 'all' || item.status === filter), [batch, filter]);
  const unresolved = mappings.some((item) => item.status === 'needs_confirmation');

  function updateGroup(anchorId: string, update: (item: InterpretationMapping) => InterpretationMapping) {
    setMappings((current) => {
      const origin = current.find((item) => item.anchor.id === anchorId);
      if (!origin) return current;
      return current.map((item) => origin.anchor.groupId && item.anchor.groupId === origin.anchor.groupId ? update(item) : item.anchor.id === anchorId ? update(item) : item);
    });
  }
  function chooseSaved(id: string) {
    setLoadedId(id);
    const savedMapping = mappingStorage.load(id);
    if (!savedMapping) return;
    setMappings((current) => current.map((mapping) => {
      const association = savedMapping.associations.find((item) => item.anchorId === mapping.anchor.id)
        ?? savedMapping.associations.find((item) => !item.anchorId && item.targetField === mapping.anchor.label);
      const candidate = association?.sourceColumn ? mapping.candidates.find((item) => item.column === association.sourceColumn && (!association.sheetName || item.sheetName === association.sheetName)) : undefined;
      return candidate ? confirmInterpretation(mapping, candidate) : mapping;
    }));
  }
  function changeSheet(name: string) {
    setSelectedSheet(name);
    const next = sheet?.sheets.find((item) => item.name === name);
    setIdentifierColumn(next?.columns[0]?.header ?? '');
    setSelectedRows([]);
  }
  function download(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement('a');
    link.href = url; link.download = fileName; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  async function runBatch() {
    if (!sheet || !doc || !spreadsheet || !('file' in spreadsheet) || !document || !('file' in document) || !activeSheet || !selectedRows.length || unresolved) return;
    setBusy(true); setError(''); setBatch(null); setProgress({ done: 0, total: selectedRows.length });
    try {
      const result = await processBatch({
        originalBuffer: await document.file.arrayBuffer(), document: doc, mappings, sheets: sheet.sheets,
        selectedSheet, rowIndices: selectedRows, identifierColumn, fileNamePattern: pattern,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setBatch(result); setFilter('all'); setInspected(result.items[0]?.rowIndex ?? null);
      const history = historyStorage.record({ spreadsheetName: spreadsheet.file.name, templateName: document.file.name, totalFilled: result.items.reduce((sum, item) => sum + item.auditReport.filledFields.length, 0), totalPending: result.items.reduce((sum, item) => sum + item.auditReport.emptyDocumentFields.length, 0), formatExported: 'Pendente' });
      setHistoryId(history.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao processar o lote.'); }
    finally { setBusy(false); }
  }
  async function exportZip() {
    if (!batch) return;
    try {
      const zip = await buildBatchZip(batch, settingsStorage.get().includeAuditInBatchZip);
      download(zip, 'DOC_OS_Pacote_Lote.zip');
      if (historyId) historyStorage.updateFormat(historyId, 'ZIP');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao gerar o ZIP local.'); }
  }
  function authorize(anchorId: string) {
    if (window.confirm('Autorizar a ediÃƒÂ§ÃƒÂ£o deste campo protegido? A decisÃƒÂ£o serÃƒÂ¡ registrada na auditoria.')) {
      setMappings((current) => current.map((item) => item.anchor.id === anchorId ? { ...item, protectedAuthorized: true } : item));
    }
  }

  return <><Header title="Processamento em Lote" description="Aplique os mesmos vÃƒÂ­nculos e regras do processamento individual a vÃƒÂ¡rios registros reais." />
    <section className="batch-step"><div className="eyebrow cyan">PASSO 1 Ã‚Â· IMPORTAÃƒâ€¡ÃƒÆ’O E MAPEAMENTO UNIVERSAL</div><div className="batch-import-grid">
      <div><input ref={sheetRef} type="file" accept=".xlsx,.xls,.ods,.csv,.txt,.pdf" hidden onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; try { setSpreadsheet({ file, result: await readSourceFile(file) }); setBatch(null); } catch (cause) { setSpreadsheet({ error: cause instanceof Error ? cause.message : 'Falha ao ler a origem.' }); } }} /><button className="batch-upload" onClick={() => sheetRef.current?.click()}><Upload size={16} />{sheet?.fileName ?? (spreadsheet && 'error' in spreadsheet ? spreadsheet.error : 'Importar origem')}</button></div>
      <div><input ref={docRef} type="file" accept=".docx,.txt,.rtf,.doc" hidden onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; try { setDocument({ file, result: await readTemplateFile(file) }); setBatch(null); } catch (cause) { setDocument({ error: cause instanceof Error ? cause.message : 'Falha ao ler o modelo.' }); } }} /><button className="batch-upload" onClick={() => docRef.current?.click()}><Upload size={16} />{doc?.fileName ?? (document && 'error' in document ? document.error : 'Importar modelo')}</button></div>
    </div>
    {doc && sheet && <><div className="batch-tools"><label>MAPEAMENTO SALVO<select value={loadedId} onChange={(e) => chooseSaved(e.target.value)}><option value="">Usar interpretaÃƒÂ§ÃƒÂ£o atual</option>{saved.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><span>{mappings.length} ÃƒÂ¢ncoras Ã‚Â· {mappings.filter((item) => item.status === 'auto_approved').length} aprovadas automaticamente</span></div>
      <div className="mapping-table-wrap"><table className="mapping-table interpretation-table"><thead><tr><th>Ãƒâ€šNCORA / ESCOPO</th><th>STATUS E CONFIANÃƒâ€¡A</th><th>ORIGEM / REVISÃƒÆ’O</th></tr></thead><tbody>{mappings.map((mapping) => <tr key={mapping.anchor.id}><td><code>{mapping.anchor.sourceText || `[${mapping.anchor.label}]`}</code><small>{mapping.anchor.section}{mapping.anchor.groupId ? ` Ã‚Â· ${mappings.filter((item) => item.anchor.groupId === mapping.anchor.groupId).length}x no documento` : ''}</small></td><td>{mapping.status} Ã‚Â· {mapping.score}/100{mapping.anchor.protectedFixed && <small>Protegido</small>}</td><td>{mapping.anchor.protectedFixed && <button className="confirm-source" onClick={() => authorize(mapping.anchor.id)}>Autorizar ediÃƒÂ§ÃƒÂ£o</button>}<select disabled={mapping.anchor.protectedFixed && !mapping.protectedAuthorized} value={mapping.selected ? `${mapping.selected.sheetName}::${mapping.selected.columnId}` : ''} onChange={(e) => { const next = mapping.candidates.find((item) => `${item.sheetName}::${item.columnId}` === e.target.value); updateGroup(mapping.anchor.id, (item) => { const candidate = next && item.candidates.find((value) => value.columnId === next.columnId && value.sheetName === next.sheetName); return candidate ? { ...confirmInterpretation(item, candidate), sourceColumns: undefined, protectedAuthorized: item.protectedAuthorized } : { ...item, selected: null, status: 'not_found' }; }); }}><option value="">Sem vÃƒÂ­nculo / manter vazio</option>{mapping.candidates.map((item) => <option key={`${item.sheetName}-${item.columnId}`} value={`${item.sheetName}::${item.columnId}`}>{item.sheetName} Ã‚Â· {item.column} Ã‚Â· {item.score}</option>)}</select>{mapping.sourceColumns && <div className="composition-editor"><strong>Ordered composition</strong>{mapping.sourceColumns.map((part, index) => <div key={`${part.sheetName}-${part.columnId}`}><select value={`${part.sheetName}::${part.columnId}`} onChange={(e) => { const [sheetName, columnId] = e.target.value.split('::'); const source = sheet?.sheets.find((item) => item.name === sheetName)?.columns.find((item) => item.id === columnId); if (!source) return; updateGroup(mapping.anchor.id, (item) => { const sourceColumns = [...(item.sourceColumns ?? [])]; sourceColumns[index] = { ...part, sheetName, columnId, column: source.sourceHeader, columnKey: source.header }; return { ...item, sourceColumns }; }); }}>{sheet?.sheets.flatMap((sourceSheet) => sourceSheet.columns.map((column) => <option key={`${sourceSheet.name}::${column.id}`} value={`${sourceSheet.name}::${column.id}`}>{sourceSheet.name} / {column.sourceHeader}</option>))}</select><button onClick={() => updateGroup(mapping.anchor.id, (item) => ({ ...item, sourceColumns: (item.sourceColumns ?? []).filter((_, position) => position !== index) }))}>Remove</button></div>)}<button onClick={() => { const available = sheet?.sheets.flatMap((sourceSheet) => sourceSheet.columns.map((column) => ({ sheetName: sourceSheet.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, separator: ', ' }))) ?? []; updateGroup(mapping.anchor.id, (item) => { const used = new Set((item.sourceColumns ?? []).map((part) => part.columnId)); const next = available.find((part) => !used.has(part.columnId)); return next ? { ...item, sourceColumns: [...(item.sourceColumns ?? []), next] } : item; }); }}>Add column</button><span>Preview: {mapping.sourceColumns.map((part) => String(sheet?.sheets.find((source) => source.name === part.sheetName)?.rows[0]?.[part.columnKey] ?? '').trim()).filter(Boolean).join(', ')}</span><button className="confirm-source" onClick={() => updateGroup(mapping.anchor.id, (item) => ({ ...item, status: 'manual_confirmed', decisionReason: 'Composition confirmed manually.' }))}>Confirm composition</button></div>}</td></tr>)}</tbody></table></div>
      {unresolved && <div className="warning-box"><AlertCircle size={16} /><span>Confirme as correspondÃƒÂªncias pendentes e composiÃƒÂ§ÃƒÂµes antes de processar o lote.</span></div>}</>}
    </section>
    {sheet && doc && activeSheet && <section className="batch-step"><div className="eyebrow cyan">PASSO 2 Ã‚Â· SELEÃƒâ€¡ÃƒÆ’O DE REGISTROS E NOMENCLATURA</div><div className="batch-tools"><label>ABA<select value={selectedSheet} onChange={(e) => changeSheet(e.target.value)}>{sheet.sheetNames.map((name) => <option key={name}>{name}</option>)}</select></label><label>COLUNA IDENTIFICADORA<select value={identifierColumn} onChange={(e) => setIdentifierColumn(e.target.value)}>{activeSheet.columns.map((column) => <option key={column.id} value={column.header}>{column.sourceHeader}</option>)}</select></label><label>PADRÃƒÆ’O DE NOME<input value={pattern} onChange={(e) => setPattern(e.target.value)} /><small>{'{template}'} Ã‚Â· {'{column}'} Ã‚Â· {'{row}'}</small></label></div>
      <p className="batch-row-note">Para as outras abas, os dados do lote sÃ£o alinhados pelo mesmo Ã­ndice de linha selecionado.</p><div className="batch-selection-actions"><label><input type="checkbox" checked={selectedRows.length === activeSheet.rows.length && activeSheet.rows.length > 0} onChange={(e) => setSelectedRows(e.target.checked ? activeSheet.rows.map((_, index) => index) : [])} />Selecionar todos ({activeSheet.rows.length})</label><span>{selectedRows.length} registro(s) selecionado(s)</span></div>
      <div className="batch-table-scroll"><table><thead><tr><th></th><th>LINHA</th>{activeSheet.headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{activeSheet.rows.map((row, index) => <tr key={index}><td><input type="checkbox" checked={selectedRows.includes(index)} onChange={(e) => setSelectedRows((current) => e.target.checked ? [...current, index].sort((a, b) => a - b) : current.filter((item) => item !== index))} /></td><td>{index + 1}</td>{activeSheet.headers.map((header) => <td key={header}>{String(row[header] ?? '')}</td>)}</tr>)}</tbody></table></div>
      <button className="primary-button" disabled={busy || !selectedRows.length || unresolved} onClick={() => void runBatch()}>{busy ? <LoaderCircle className="spin" size={15} /> : <CheckCircle2 size={15} />}Processar {selectedRows.length} registro(s)</button>{busy && <div className="batch-progress"><progress value={progress.done} max={progress.total || 1} /><span>{progress.done} / {progress.total}</span></div>}
    </section>}
    {batch && <section className="batch-step"><div className="eyebrow cyan">PASSO 3 Ã‚Â· AUDITORIA E EXPORTAÃƒâ€¡ÃƒÆ’O</div><div className="batch-summary"><article><span>Total gerado</span><strong>{batch.summary.total}</strong></article><article><span>Prontos</span><strong>{batch.summary.ready}</strong></article><article><span>Requerem revisÃƒÂ£o</span><strong>{batch.summary.needsReview}</strong></article><article><span>Erros</span><strong>{batch.summary.errors}</strong></article></div><div className="batch-results-tools"><div>{(['all', 'ready', 'needs_review'] as ResultFilter[]).map((value) => <button key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{value === 'all' ? 'Todos' : value === 'ready' ? 'Prontos' : 'Requerem revisÃƒÂ£o'}</button>)}</div><button className="primary-button" onClick={() => void exportZip()}><FileArchive size={16} />Baixar Pacote Completo (.ZIP)</button></div>
      <div className="batch-result-list">{visibleItems.map((item) => <article key={item.rowIndex} className={item.status}><div><strong>Registro {item.rowIndex + 1} Ã‚Â· {item.fileName}</strong><span>{item.status === 'ready' ? 'Pronto sem pendÃƒÂªncias' : `Requer revisÃƒÂ£o Ã‚Â· ${item.auditReport.emptyDocumentFields.length} campo(s) vazio(s) Ã‚Â· ${item.auditReport.errors.length} erro(s)`}</span>{item.auditReport.emptyDocumentFields.map((field, index) => <small key={`${field.tag}-${index}`}>{field.tag}: {field.reason}{field.sourceColumn ? ` Ã‚Â· ${field.sourceColumn}` : ''}</small>)}{item.auditReport.errors.map((issue, index) => <small className="batch-error-detail" key={`${issue.code}-${index}`}>ERROR {issue.code}: {issue.message}</small>)}{item.auditReport.warnings.map((issue, index) => <small key={`${issue.code}-${index}`}>ALERT {issue.message}</small>)}</div><div><button onClick={() => setInspected(item.rowIndex)}><FileText size={14} />Inspecionar</button>{item.docxBuffer && <button onClick={() => download(new Blob([item.docxBuffer!], { type: item.fileName.endsWith('.rtf') ? 'application/rtf' : item.fileName.endsWith('.txt') ? 'text/plain;charset=utf-8' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), item.fileName)}><Download size={14} />{item.fileName.endsWith('.docx') ? 'DOCX' : 'Baixar'}</button>}</div></article>)}</div>
      {inspected !== null && batch && (() => { const item = batch.items.find((candidate) => candidate.rowIndex === inspected); if (!item?.docxBuffer) return null; const blob = new Blob([item.docxBuffer], { type: item.fileName.endsWith('.rtf') ? 'application/rtf' : item.fileName.endsWith('.txt') ? 'text/plain;charset=utf-8' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }); return <div className="batch-preview"><h3>Preview - registro {inspected + 1}</h3>{item.fileName.endsWith('.docx') ? <DocumentPreview blob={blob} onReady={() => undefined} /> : <pre className="text-template-preview">{item.fileName.endsWith('.rtf') ? visibleRtf(new TextDecoder('windows-1252').decode(item.docxBuffer)) : new TextDecoder().decode(item.docxBuffer)}</pre>}</div>; })()}
      <details className="batch-report"><summary>RelatÃƒÂ³rio consolidado de auditoria (.txt)</summary><pre>{batch.consolidatedReportText}</pre><button className="secondary-button" onClick={() => download(new Blob([batch.consolidatedReportText], { type: 'text/plain;charset=utf-8' }), 'RELATORIO_AUDITORIA_LOTE.txt')}><Download size={14} />Baixar relatÃƒÂ³rio</button></details>
    </section>}
    {error && <div className="error-box"><AlertCircle size={16} />{error}</div>}<div className="privacy-note"><LockKeyhole size={16} /><span>Processamento do lote e criaÃƒÂ§ÃƒÂ£o do ZIP locais no navegador.</span></div>
  </>;
}


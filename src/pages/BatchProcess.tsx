import { AppSelect } from '../components/AppSelect';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileArchive, FileText, LoaderCircle, LockKeyhole, Upload } from 'lucide-react';
import { InterpretationMapping, ParsedSpreadsheet, SavedMapping, StructuredDocument } from '../core/types';
import { readSourceFile } from '../core/readers/textSourceReader';
import { readTemplateFile } from '../core/readers/textTemplateReader';
import { visibleRtf } from '../core/readers/textTemplateReader';
import { confirmInterpretation, interpretAnchors } from '../core/mapper/fieldMapper';
import { BatchResult, buildBatchZip, processBatch } from '../core/engine/batchProcessor';
import { historyStorage } from '../core/storage/historyStorage';
import { formatAuditReportText } from '../core/audit/auditEngine';
import { localArchiveStorage } from '../core/storage/localArchiveStorage';
import { mappingStorage } from '../core/storage/mappingStorage';
import { settingsStorage } from '../core/storage/settingsStorage';
import { transformDatePart } from '../core/engine/docxFiller';
import { hasCompleteMappingSet } from '../core/engine/mappingReadiness';
import { selectPrimaryPersonColumn } from '../core/catalog/semanticDictionary';
import { removeFieldHighlightsFromDocx } from '../core/export/docxHighlightCleaner';
import { applyBatchHighlightPreference } from '../core/export/batchHighlightExport';
import { DocumentPreview } from '../components/DocumentPreview';
import { Header } from '../components/layout/Header';

type LoadState<T> = { file: File; result: T } | { error: string } | null;
type ResultFilter = 'all' | 'ready' | 'needs_review';
type MappingFilter = 'review' | 'automatic' | 'protected' | 'all';

function anchorDisplayLabel(anchor: InterpretationMapping['anchor']): string {
  const normalized = anchor.label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const generic = ['numero', 'n', 'dia', 'mes', 'data', 'data limite', 'valor', 'prazo'].includes(normalized);
  const marker = anchor.sourceText || '[' + anchor.label + ']';
  return generic && anchor.precedingLabel ? anchor.precedingLabel + ' ' + marker : marker;
}
function sectionLabel(section: string): string { return ({contracting_party: 'Contratante', representative: 'Representante', service_provider: 'Contratado', address_contacts: 'Endereço e contatos', bank_details: 'Dados bancários', event_details: 'Evento', payment_terms: 'Pagamento', closing_date: 'Fecho e data', signatures: 'Assinaturas', witnesses: 'Testemunhas', clauses: 'Cláusulas', general: 'Geral'} as Record<string, string>)[section] ?? 'Geral'; }
function mappingStatusLabel(status: InterpretationMapping['status']): string { return ({auto_approved: 'Automático', needs_confirmation: 'Revisar', not_found: 'Sem dado', manual_confirmed: 'Confirmado'})[status]; }

export function BatchProcess({ initialTemplate }: { initialTemplate?: { file: File; mappingId?: string; requestId: number } | null }) {
  const [spreadsheet, setSpreadsheet] = useState<LoadState<ParsedSpreadsheet>>(null);
  const [document, setDocument] = useState<LoadState<StructuredDocument>>(null);
  const [mappings, setMappings] = useState<InterpretationMapping[]>([]);
  const [mappingFilter, setMappingFilter] = useState<MappingFilter>('review');
  const [selectedSheet, setSelectedSheet] = useState('');
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  const [identifierColumn, setIdentifierColumn] = useState('');
  const [pattern, setPattern] = useState(() => settingsStorage.get().fileNamePattern);
  const [saved, setSaved] = useState<SavedMapping[]>([]);
  const [loadedId, setLoadedId] = useState('');
  const [batch, setBatch] = useState<BatchResult | null>(null);
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [inspected, setInspected] = useState<number | null>(null);
  const [inspectedBlob, setInspectedBlob] = useState<Blob | null>(null);
  const [keepOriginalHighlights, setKeepOriginalHighlights] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedInHistory, setSavedInHistory] = useState(false);
  const sheetRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setSaved(mappingStorage.list()); }, []);
  useEffect(() => {
    if (!initialTemplate) return;
    void readTemplateFile(initialTemplate.file).then((result) => setDocument({ file: initialTemplate.file, result }))
      .catch((cause) => setDocument({ error: cause instanceof Error ? cause.message : 'Falha ao abrir o modelo salvo.' }));
  }, [initialTemplate]);
  useEffect(() => {
    if (spreadsheet && 'result' in spreadsheet && document && 'result' in document) {
      const interpreted = interpretAnchors(document.result.anchors, spreadsheet.result.sheets, { autoApprovalThreshold: settingsStorage.get().autoApprovalThreshold });
      const savedMapping = initialTemplate?.mappingId ? mappingStorage.load(initialTemplate.mappingId) : null;
      const restored = savedMapping ? interpreted.map((item) => {
        const association = savedMapping.associations.find((entry) => entry.anchorId === item.anchor.id)
          ?? savedMapping.associations.find((entry) => !entry.anchorId && entry.targetField === item.anchor.label);
        const candidate = association?.sourceColumn ? item.candidates.find((entry) => entry.column === association.sourceColumn && (!association.sheetName || association.sheetName === entry.sheetName)) : undefined;
        return candidate ? confirmInterpretation(item, candidate) : item;
      }) : interpreted;
      setMappings(restored);
      setLoadedId(savedMapping?.id ?? '');
      setMappingFilter(restored.some((item) => !item.anchor.protectedFixed && (item.status === 'needs_confirmation' || item.status === 'not_found')) ? 'review' : 'automatic');
      setSelectedSheet(spreadsheet.result.selectedSheet);
      setSelectedRows([]);
      const initial = spreadsheet.result.sheets.find((item) => item.name === spreadsheet.result.selectedSheet);
      setIdentifierColumn(initial ? selectPrimaryPersonColumn(initial.columns) ?? '' : '');
    }
  }, [spreadsheet, document, initialTemplate]);

  const sheet = spreadsheet && 'result' in spreadsheet ? spreadsheet.result : null;
  const doc = document && 'result' in document ? document.result : null;
  const mappingReady = !!doc && hasCompleteMappingSet(doc.anchors, mappings);
  const activeSheet = sheet?.sheets.find((item) => item.name === selectedSheet) ?? null;
  const visibleItems = useMemo(() => (batch?.items ?? []).filter((item) => filter === 'all' || item.status === filter), [batch, filter]);
  const mappingCounts = { review: mappings.filter((item) => !item.anchor.protectedFixed && (item.status === 'needs_confirmation' || item.status === 'not_found')).length, automatic: mappings.filter((item) => item.status === 'auto_approved' || item.status === 'manual_confirmed').length, protected: mappings.filter((item) => item.anchor.protectedFixed).length, all: mappings.length };
  const visibleMappings = mappings.filter((item) => mappingFilter === 'all' || mappingFilter === 'protected' && item.anchor.protectedFixed || mappingFilter === 'review' && !item.anchor.protectedFixed && (item.status === 'needs_confirmation' || item.status === 'not_found') || mappingFilter === 'automatic' && (item.status === 'auto_approved' || item.status === 'manual_confirmed'));
  const suggestedMappings = mappings.filter((item) => !item.anchor.protectedFixed && item.status === 'needs_confirmation' && !!item.selected);

  useEffect(() => {
    if (inspected === null || !batch || !doc || !document || !('file' in document)) { setInspectedBlob(null); return; }
    const item = batch.items.find((candidate) => candidate.rowIndex === inspected);
    if (!item?.docxBuffer) { setInspectedBlob(null); return; }
    let cancelled = false;
    void (async () => {
      let buffer = item.docxBuffer!;
      if (!keepOriginalHighlights && item.fileName.toLowerCase().endsWith('.docx')) {
        buffer = removeFieldHighlightsFromDocx(await document.file.arrayBuffer(), buffer, doc.anchors);
      }
      if (!cancelled) setInspectedBlob(new Blob([buffer], { type: item.fileName.toLowerCase().endsWith('.docx') ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : item.fileName.endsWith('.rtf') ? 'application/rtf' : 'text/plain;charset=utf-8' }));
    })().catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Falha ao preparar a prévia do registro.'); });
    return () => { cancelled = true; };
  }, [inspected, batch, document, doc, keepOriginalHighlights]);

  async function buildExportBatch(preserveHighlights: boolean): Promise<BatchResult> {
    if (!batch || !doc || !document || !('file' in document) || preserveHighlights) return batch!;
    const originalBuffer = await document.file.arrayBuffer();
    return applyBatchHighlightPreference(batch, originalBuffer, doc.anchors, false);
  }

  async function downloadBatchItem(item: BatchResult['items'][number]) {
    if (!item.docxBuffer) return;
    const exportBatch = await buildExportBatch(keepOriginalHighlights);
    const buffer = exportBatch.items.find((candidate) => candidate.rowIndex === item.rowIndex)?.docxBuffer;
    if (buffer) download(new Blob([buffer], { type: item.fileName.endsWith('.rtf') ? 'application/rtf' : item.fileName.endsWith('.txt') ? 'text/plain;charset=utf-8' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), item.fileName);
  }

  function approveAllSuggestions() {
    setMappings((current) => current.map((item) => !item.anchor.protectedFixed && item.status === 'needs_confirmation' && item.selected ? confirmInterpretation(item, item.selected) : item));
    setMappingFilter('automatic');
  }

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
    setIdentifierColumn(next ? selectPrimaryPersonColumn(next.columns) ?? '' : '');
    setSelectedRows([]);
  }
  function download(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement('a');
    link.href = url; link.download = fileName; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  async function runBatch() {
    if (!sheet || !doc || !spreadsheet || !('file' in spreadsheet) || !document || !('file' in document) || !activeSheet || !selectedRows.length || !hasCompleteMappingSet(doc.anchors, mappings)) return;
    setBusy(true); setError(''); setBatch(null); setInspectedBlob(null); setKeepOriginalHighlights(false); setProgress({ done: 0, total: selectedRows.length });
    try {
      const result = await processBatch({
        originalBuffer: await document.file.arrayBuffer(), document: doc, mappings, sheets: sheet.sheets,
        selectedSheet, rowIndices: selectedRows, identifierColumn, fileNamePattern: pattern,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setBatch(result); setFilter('all'); setInspected(result.items[0]?.rowIndex ?? null); setSavedInHistory(false);
      const history = historyStorage.record({ spreadsheetName: spreadsheet.file.name, templateName: document.file.name, totalFilled: result.items.reduce((sum, item) => sum + item.auditReport.filledFields.length, 0), totalPending: result.items.reduce((sum, item) => sum + item.auditReport.emptyDocumentFields.filter((field) => !field.protectedFixed).length, 0), formatExported: 'Pendente' });
      setHistoryId(history.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao processar o lote.'); }
    finally { setBusy(false); }
  }
  async function saveBatchToHistory() {
    if (!batch || !historyId) return;
    if (!window.confirm('Os documentos do lote e seus relatórios contêm dados da planilha. Guardar os resultados gerados neste navegador?')) return;
    try {
      const exportBatch = await buildExportBatch(keepOriginalHighlights);
      const artifacts = exportBatch.items.filter((item) => item.docxBuffer && item.auditReport.valid).map((item) => {
        const mimeType = item.fileName.endsWith('.rtf') ? 'application/rtf' : item.fileName.endsWith('.txt') ? 'text/plain;charset=utf-8' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        return { historyId, kind: 'document' as const, fileName: item.fileName, mimeType, blob: new Blob([item.docxBuffer!], { type: mimeType }), auditReportText: formatAuditReportText(item.auditReport) };
      });
      if (!artifacts.length) { setError('Nenhum documento íntegro foi gerado para salvar.'); return; }
      await localArchiveStorage.saveHistoryArtifacts(artifacts); setSavedInHistory(true); setError('');
    } catch (cause) { setError(cause instanceof Error ? `Nenhum resultado foi confirmado como salvo. ${cause.message}` : 'Não foi possível guardar os resultados do lote.'); }
  }
  async function saveZipToHistory() {
    if (!batch || !historyId) return;
    if (!window.confirm('O ZIP contém documentos com dados da planilha e o relatório do lote. Guardar o pacote neste navegador?')) return;
    try {
      const exportBatch = await buildExportBatch(keepOriginalHighlights);
      const blob = await buildBatchZip(exportBatch, settingsStorage.get().includeAuditInBatchZip);
      await localArchiveStorage.saveHistoryArtifact({ historyId, kind: 'batch_zip', fileName: 'DOC_OS_Pacote_Lote.zip', mimeType: 'application/zip', blob, auditReportText: batch.consolidatedReportText });
      setSavedInHistory(true); setError('');
    } catch (cause) { setError(cause instanceof Error ? `O ZIP não foi salvo. ${cause.message}` : 'Não foi possível guardar o ZIP.'); }
  }
  async function exportZip() {
    if (!batch) return;
    try {
      const exportBatch = await buildExportBatch(keepOriginalHighlights);
      const zip = await buildBatchZip(exportBatch, settingsStorage.get().includeAuditInBatchZip);
      download(zip, 'DOC_OS_Pacote_Lote.zip');
      if (historyId) historyStorage.updateFormat(historyId, 'ZIP');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao gerar o ZIP local.'); }
  }
  function authorize(anchorId: string) {
    if (window.confirm('Autorizar a edição deste campo protegido? A decisão será registrada na auditoria.')) {
      setMappings((current) => current.map((item) => item.anchor.id === anchorId ? { ...item, protectedAuthorized: true } : item));
    }
  }

  return <><Header title="Documentos em lote" description="Aplique os mesmos vínculos e regras do processamento individual a vários registros reais." />
    <section className="batch-step"><div className="eyebrow cyan">PASSO 1 · IMPORTAÇÃO E MAPEAMENTO UNIVERSAL</div><div className="batch-import-grid">
      <div><input ref={sheetRef} type="file" accept=".xlsx,.xls,.ods,.csv,.txt,.pdf" hidden onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; setBusy(true); setMappings([]); setSelectedRows([]); setBatch(null); try { setSpreadsheet({ file, result: await readSourceFile(file) }); } catch (cause) { setSpreadsheet({ error: cause instanceof Error ? cause.message : 'Falha ao ler a origem.' }); } finally { setBusy(false); } }} /><button className="batch-upload" onClick={() => sheetRef.current?.click()}><Upload size={16} />{sheet?.fileName ?? (spreadsheet && 'error' in spreadsheet ? spreadsheet.error : 'Importar origem')}</button></div>
      <div><input ref={docRef} type="file" accept=".docx,.txt,.rtf,.doc" hidden onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; setBusy(true); setMappings([]); setSelectedRows([]); setBatch(null); try { setDocument({ file, result: await readTemplateFile(file) }); } catch (cause) { setDocument({ error: cause instanceof Error ? cause.message : 'Falha ao ler o modelo.' }); } finally { setBusy(false); } }} /><button className="batch-upload" onClick={() => docRef.current?.click()}><Upload size={16} />{doc?.fileName ?? (document && 'error' in document ? document.error : 'Importar modelo')}</button></div>
    </div>
    {doc && sheet && <><div className="batch-tools"><label>MAPEAMENTO SALVO<AppSelect value={loadedId} onChange={(e) => chooseSaved(e.target.value)}><option value="">Usar interpretação atual</option>{saved.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</AppSelect></label><span>{mappings.length} âncoras · {mappings.filter((item) => item.status === 'auto_approved').length} aprovadas automaticamente</span></div>
      <div className="mapping-table-wrap"><div className="mapping-filters">{(['review', 'automatic', 'protected', 'all'] as const).map((filter) => <button key={filter} className={mappingFilter === filter ? 'active' : ''} onClick={() => setMappingFilter(filter)}>{filter === 'review' ? 'Revisar' : filter === 'automatic' ? 'Automáticos' : filter === 'protected' ? 'Protegidos' : 'Todos'} ({mappingCounts[filter]})</button>)}{suggestedMappings.length > 0 && <button className="approve-suggestions" onClick={approveAllSuggestions}>Aprovar todas as sugestões ({suggestedMappings.length})</button>}</div><table className="mapping-table interpretation-table"><thead><tr><th>ÂNCORA / ESCOPO</th><th>STATUS E CONFIANÇA</th><th>ORIGEM / REVISÃO</th></tr></thead><tbody>{visibleMappings.map((mapping) => <tr key={mapping.anchor.id}><td><code>{anchorDisplayLabel(mapping.anchor)}</code><small>{sectionLabel(mapping.anchor.section)}{mapping.anchor.groupId ? ` · ${mappings.filter((item) => item.anchor.groupId === mapping.anchor.groupId).length}x no documento` : ''}</small></td><td>{mappingStatusLabel(mapping.status)} · {mapping.score}/100{mapping.anchor.protectedFixed && <small>Protegido</small>}</td><td>{mapping.anchor.protectedFixed && <button className="confirm-source" onClick={() => authorize(mapping.anchor.id)}>Autorizar edição</button>}<AppSelect disabled={mapping.anchor.protectedFixed && !mapping.protectedAuthorized} value={mapping.selected ? `${mapping.selected.sheetName}::${mapping.selected.columnId}` : mapping.sourceColumns?.length ? 'composition' : ''} onChange={(e) => { const next = mapping.candidates.find((item) => `${item.sheetName}::${item.columnId}` === e.target.value); updateGroup(mapping.anchor.id, (item) => { const candidate = next && item.candidates.find((value) => value.columnId === next.columnId && value.sheetName === next.sheetName); return candidate ? { ...confirmInterpretation(item, candidate), sourceColumns: undefined, protectedAuthorized: item.protectedAuthorized } : e.target.value === 'composition' ? { ...item, status: 'manual_confirmed', decisionReason: 'Composição confirmada manualmente.' } : { ...item, selected: null, status: 'not_found' }; }); }}><option value="">Sem vínculo / manter vazio</option>{mapping.sourceColumns?.length ? <option value="composition">Composição ordenada ({mapping.sourceColumns.length} colunas)</option> : null}{mapping.candidates.map((item) => <option key={`${item.sheetName}-${item.columnId}`} value={`${item.sheetName}::${item.columnId}`}>{item.sheetName} · {item.column} · {item.score}</option>)}</AppSelect>{mapping.selected && <small className="mapping-preview">Prévia: {(() => { const raw = String(sheet?.sheets.find((source) => source.name === mapping.selected?.sheetName)?.rows[0]?.[mapping.selected.columnKey] ?? ''); return mapping.transform ? transformDatePart(raw, mapping.transform) : raw; })()}</small>}{mapping.status === 'needs_confirmation' && mapping.selected && <button className="confirm-source" onClick={() => updateGroup(mapping.anchor.id, (item) => item.selected ? confirmInterpretation(item, item.selected) : item)}>Confirmar</button>}{mapping.sourceColumns && <details className="composition-details"><summary>Editar colunas ({mapping.sourceColumns.length}) · {mapping.sourceColumns.map((part) => String(sheet?.sheets.find((source) => source.name === part.sheetName)?.rows[0]?.[part.columnKey] ?? '').trim()).filter(Boolean).join(', ') || 'vazio'}</summary><div className="composition-editor"><strong>Composição ordenada</strong>{mapping.sourceColumns.map((part, index) => <div key={`${part.sheetName}-${part.columnId}`}><AppSelect value={`${part.sheetName}::${part.columnId}`} onChange={(e) => { const [sheetName, columnId] = e.target.value.split('::'); const source = sheet?.sheets.find((item) => item.name === sheetName)?.columns.find((item) => item.id === columnId); if (!source) return; updateGroup(mapping.anchor.id, (item) => { const sourceColumns = [...(item.sourceColumns ?? [])]; sourceColumns[index] = { ...part, sheetName, columnId, column: source.sourceHeader, columnKey: source.header }; return { ...item, sourceColumns }; }); }}>{sheet?.sheets.flatMap((sourceSheet) => sourceSheet.columns.map((column) => <option key={`${sourceSheet.name}::${column.id}`} value={`${sourceSheet.name}::${column.id}`}>{sourceSheet.name} / {column.sourceHeader}</option>))}</AppSelect><button onClick={() => updateGroup(mapping.anchor.id, (item) => ({ ...item, sourceColumns: (item.sourceColumns ?? []).filter((_, position) => position !== index) }))}>Remover</button></div>)}<button onClick={() => { const available = sheet?.sheets.flatMap((sourceSheet) => sourceSheet.columns.map((column) => ({ sheetName: sourceSheet.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, separator: ', ' }))) ?? []; updateGroup(mapping.anchor.id, (item) => { const used = new Set((item.sourceColumns ?? []).map((part) => part.columnId)); const next = available.find((part) => !used.has(part.columnId)); return next ? { ...item, sourceColumns: [...(item.sourceColumns ?? []), next] } : item; }); }}>Adicionar coluna</button><span>Prévia: {mapping.sourceColumns.map((part) => String(sheet?.sheets.find((source) => source.name === part.sheetName)?.rows[0]?.[part.columnKey] ?? '').trim()).filter(Boolean).join(', ')}</span><button className="confirm-source" onClick={() => updateGroup(mapping.anchor.id, (item) => ({ ...item, status: 'manual_confirmed', decisionReason: 'Composição confirmada manualmente.' }))}>Confirmar composição</button></div></details>}</td></tr>)}</tbody></table></div></>}
    </section>
    {sheet && doc && activeSheet && <section className="batch-step"><div className="eyebrow cyan">PASSO 2 · SELEÇÃO DE REGISTROS E NOMENCLATURA</div><div className="batch-tools"><label>ABA<AppSelect value={selectedSheet} onChange={(e) => changeSheet(e.target.value)}>{sheet.sheetNames.map((name) => <option key={name}>{name}</option>)}</AppSelect></label><label>COLUNA IDENTIFICADORA<AppSelect value={identifierColumn} onChange={(e) => setIdentifierColumn(e.target.value)}>{activeSheet.columns.map((column) => <option key={column.id} value={column.header}>{column.sourceHeader}</option>)}</AppSelect></label><label>PADRÃO DE NOME<input value={pattern} onChange={(e) => setPattern(e.target.value)} /><small>{'{template}'} · {'{column}'} · {'{row}'}</small></label></div>
      <p className="batch-row-note">Para as outras abas, os dados do lote são alinhados pelo mesmo índice de linha selecionado.</p><div className="batch-selection-actions"><label><input type="checkbox" checked={selectedRows.length === activeSheet.rows.length && activeSheet.rows.length > 0} onChange={(e) => setSelectedRows(e.target.checked ? activeSheet.rows.map((_, index) => index) : [])} />Selecionar todos ({activeSheet.rows.length})</label><span>{selectedRows.length} registro(s) selecionado(s)</span></div>
      <div className="batch-table-scroll"><table><thead><tr><th></th><th>LINHA</th>{activeSheet.headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{activeSheet.rows.map((row, index) => <tr key={index}><td><input type="checkbox" checked={selectedRows.includes(index)} onChange={(e) => setSelectedRows((current) => e.target.checked ? [...current, index].sort((a, b) => a - b) : current.filter((item) => item !== index))} /></td><td>{index + 1}</td>{activeSheet.headers.map((header) => <td key={header}>{String(row[header] ?? '')}</td>)}</tr>)}</tbody></table></div>
      <button className="primary-button" disabled={busy || !selectedRows.length || !mappingReady} onClick={() => void runBatch()}>{busy ? <LoaderCircle className="spin" size={15} /> : <CheckCircle2 size={15} />}Gerar {selectedRows.length} documento(s)</button>{busy && <div className="batch-progress"><progress value={progress.done} max={progress.total || 1} /><span>{progress.done} / {progress.total}</span></div>}
    </section>}
    {batch && <section className="batch-step"><div className="eyebrow cyan">PASSO 3 · AUDITORIA E EXPORTAÇÃO</div><div className="batch-summary"><article><span>Total gerado</span><strong>{batch.summary.total}</strong></article><article><span>Prontos</span><strong>{batch.summary.ready}</strong></article><article><span>Requerem revisão</span><strong>{batch.summary.needsReview}</strong></article><article><span>Erros</span><strong>{batch.summary.errors}</strong></article></div><div className="batch-results-tools"><div>{(['all', 'ready', 'needs_review'] as ResultFilter[]).map((value) => <button key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{value === 'all' ? 'Todos' : value === 'ready' ? 'Prontos' : 'Requerem revisão'}</button>)}</div><button className="primary-button" onClick={() => void exportZip()}><FileArchive size={16} />Baixar Pacote Completo (.ZIP)</button><button className="secondary-button" disabled={savedInHistory} onClick={() => void saveBatchToHistory()}>{savedInHistory ? <CheckCircle2 size={15} /> : <Download size={15} />}{savedInHistory ? 'Salvo no Histórico' : 'Salvar documentos no Histórico'}</button><button className="secondary-button" onClick={() => void saveZipToHistory()}><FileArchive size={15} />Guardar ZIP no Histórico</button></div>
      {batch.items.some((item) => !item.docxBuffer || !item.auditReport.valid) && <p className="batch-zip-exclusion">Registros com falha técnica serão excluídos do ZIP; os demais documentos permanecem disponíveis.</p>}<label className="highlight-export-option"><input type="checkbox" checked={keepOriginalHighlights} onChange={(event) => setKeepOriginalHighlights(event.target.checked)} />Manter destaques originais do documento</label><div className="batch-result-list">{visibleItems.map((item) => <article key={item.rowIndex} className={item.status}><div><strong>Registro {item.rowIndex + 1} · {item.fileName}</strong><span>{item.status === 'ready' ? 'Pronto sem pendências' : `Requer revisão · ${item.auditReport.emptyDocumentFields.filter((field) => !field.protectedFixed).length} campo(s) pendente(s) · ${item.auditReport.errors.length} erro(s)`}</span><details className="batch-item-audit"><summary>Ver auditoria · {item.auditReport.emptyDocumentFields.filter((field) => !field.protectedFixed).length} pendência(s) · {item.auditReport.warnings.length + item.auditReport.errors.length} alerta(s)</summary>{item.auditReport.emptyDocumentFields.filter((field) => !field.protectedFixed).map((field, index) => <small key={`${field.tag}-${index}`}>{field.tag}: {field.reason}{field.sourceColumn ? ` · ${field.sourceColumn}` : ''}</small>)}{item.auditReport.errors.map((issue, index) => <small className="batch-error-detail" key={`${issue.code}-${index}`}>Erro {issue.code}: {issue.message}</small>)}{item.auditReport.warnings.map((issue, index) => <small key={`${issue.code}-${index}`}>Alerta: {issue.message}</small>)}</details></div><div><button onClick={() => setInspected(item.rowIndex)}><FileText size={14} />Inspecionar</button>{item.docxBuffer && item.auditReport.valid && <button onClick={() => void downloadBatchItem(item)}><Download size={14} />{item.fileName.endsWith('.docx') ? 'DOCX' : 'Baixar'}</button>}</div></article>)}</div>
      {inspected !== null && batch && (() => { const item = batch.items.find((candidate) => candidate.rowIndex === inspected); if (!item?.docxBuffer || !inspectedBlob) return null; return <div className="batch-preview"><h3>Prévia · registro {inspected + 1}</h3>{item.fileName.endsWith('.docx') ? <DocumentPreview blob={inspectedBlob} onReady={() => undefined} /> : <pre className="text-template-preview">{item.fileName.endsWith('.rtf') ? visibleRtf(new TextDecoder('windows-1252').decode(item.docxBuffer)) : new TextDecoder().decode(item.docxBuffer)}</pre>}</div>; })()}
      <details className="batch-report"><summary>Relatório consolidado de auditoria (.txt)</summary><pre>{batch.consolidatedReportText}</pre><button className="secondary-button" onClick={() => download(new Blob([batch.consolidatedReportText], { type: 'text/plain;charset=utf-8' }), 'RELATORIO_AUDITORIA_LOTE.txt')}><Download size={14} />Baixar relatório</button></details>
    </section>}
    {error && <div className="error-box"><AlertCircle size={16} />{error}</div>}<div className="privacy-note"><LockKeyhole size={16} /><span>Processamento do lote e criação do ZIP locais no navegador.</span></div>
  </>;
}


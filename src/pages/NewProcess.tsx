import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Download, FileText, LoaderCircle, LockKeyhole, Save, Upload, X } from 'lucide-react';
import { AnchorKind, AuditReport, InterpretationMapping, ParsedSpreadsheet, ReaderError, SavedMapping, StructuredDocument } from '../core/types';
import { readSourceFile } from '../core/readers/textSourceReader';
import { readTemplateFile } from '../core/readers/textTemplateReader';
import { visibleRtf } from '../core/readers/textTemplateReader';
import { confirmInterpretation, findValueConflicts, interpretAnchors } from '../core/mapper/fieldMapper';
import { fillInterpretedDocument, transformDatePart } from '../core/engine/docxFiller';
import { mappingStorage } from '../core/storage/mappingStorage';
import { createInterpretationAudit, formatAuditReportText } from '../core/audit/auditEngine';
import { suggestOutputName } from '../core/export/fileName';
import { exportRenderedDocumentPdf } from '../core/export/pdfExporter';
import { historyStorage } from '../core/storage/historyStorage';
import { settingsStorage } from '../core/storage/settingsStorage';
import { selectPrimaryPersonColumn } from '../core/catalog/semanticDictionary';
import { DocumentPreview } from '../components/DocumentPreview';
import { Header } from '../components/layout/Header';

type LoadState<T> = { file: File; result: T } | { error: string } | null;
type MappingFilter = 'review' | 'automatic' | 'protected' | 'all';
export function NewProcess({ initialSourceFile }: { initialSourceFile?: File | null } = {}) {
  const [spreadsheet, setSpreadsheet] = useState<LoadState<ParsedSpreadsheet>>(null);
  const [document, setDocument] = useState<LoadState<StructuredDocument>>(null);
  const [mappings, setMappings] = useState<InterpretationMapping[]>([]);
  const [mappingFilter, setMappingFilter] = useState<MappingFilter>('review');
  const [selectedRows, setSelectedRows] = useState<Record<string, number>>({});
  const [whyOpen, setWhyOpen] = useState<string | null>(null);
  const [stored, setStored] = useState<SavedMapping[]>([]);
  const [loaded, setLoaded] = useState<SavedMapping | null>(null);
  const [selectedRow, setSelectedRow] = useState(0);
  const [busy, setBusy] = useState<'sheet' | 'doc' | 'process' | 'pdf' | null>(null);
  const [error, setError] = useState('');
  const [audit, setAudit] = useState<AuditReport | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewText, setPreviewText] = useState('');
  const [previewReady, setPreviewReady] = useState(false);
  const [outputName, setOutputName] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const exportRoot = useRef<HTMLDivElement>(null);
  const sheetInput = useRef<HTMLInputElement>(null);
  const docInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState<'sheet' | 'doc' | null>(null);

  useEffect(() => { setStored(mappingStorage.list()); }, []);
  useEffect(() => {
    if (!initialSourceFile) return;
    setLoaded(null); setAudit(null); setPreviewBlob(null); setPreviewReady(false); setError('');
    void readSourceFile(initialSourceFile).then((result) => setSpreadsheet({ file: initialSourceFile, result }))
      .catch((cause) => setSpreadsheet({ error: cause instanceof Error ? cause.message : 'Falha ao ler o texto OCR como fonte de dados.' }));
  }, [initialSourceFile]);
  useEffect(() => {
    if (spreadsheet && 'result' in spreadsheet && document && 'result' in document) {
      const sheets = spreadsheet.result.sheets;
      const interpreted = interpretAnchors(document.result.anchors, sheets, { autoApprovalThreshold: settingsStorage.get().autoApprovalThreshold }).map((mapping) => {
        const saved = loaded?.associations.find((association) => association.anchorId === mapping.anchor.id && association.sourceColumn)
          ?? loaded?.associations.find((association) => !association.anchorId && association.targetField === mapping.anchor.label && association.sourceColumn);
        if (!saved) return mapping;
        const candidate = mapping.candidates.find((item) => item.column === saved.sourceColumn && (!saved.sheetName || item.sheetName === saved.sheetName));
        return candidate ? confirmInterpretation(mapping, candidate) : mapping;
      });
      setMappings(interpreted);
      setMappingFilter(interpreted.some((item) => !item.anchor.protectedFixed && (item.status === 'needs_confirmation' || item.status === 'not_found')) ? 'review' : 'automatic');
      setSelectedRows((current) => Object.fromEntries(sheets.map((sheet) => [sheet.name, Math.min(current[sheet.name] ?? 0, Math.max(0, sheet.rows.length - 1))])));
      setSelectedRow((index) => Math.min(index, Math.max(0, spreadsheet.result.rows.length - 1)));
    } else { setMappings([]); setSelectedRows({}); }
  }, [spreadsheet, document, loaded]);
  useEffect(() => {
    setAudit(null); setPreviewBlob(null); setPreviewText(''); setPreviewReady(false); setAcknowledged(false); setHistoryId(null); setOutputName('');
  }, [spreadsheet, document, mappings, selectedRow, selectedRows]);

  async function handleSpreadsheet(file?: File) {
    if (!file) return;
    setBusy('sheet'); setError(''); setLoaded(null); setAudit(null); setPreviewBlob(null); setPreviewReady(false); setHistoryId(null); setAcknowledged(false);
    try { setSpreadsheet({ file, result: await readSourceFile(file) }); }
    catch (cause) { setSpreadsheet({ error: cause instanceof ReaderError ? cause.message : 'Falha inesperada ao ler a planilha.' }); }
    finally { setBusy(null); }
  }
  async function handleDocument(file?: File) {
    if (!file) return;
    setBusy('doc'); setError(''); setLoaded(null); setAudit(null); setPreviewBlob(null); setPreviewReady(false); setHistoryId(null); setAcknowledged(false);
    try { setDocument({ file, result: await readTemplateFile(file) }); }
    catch (cause) { setDocument({ error: cause instanceof ReaderError ? cause.message : 'Falha inesperada ao ler o documento.' }); }
    finally { setBusy(null); }
  }
  const sheet = spreadsheet && 'result' in spreadsheet ? spreadsheet.result : null;
  const doc = document && 'result' in document ? document.result : null;
  const selectedData = sheet?.rows[selectedRow] ?? {};
  const hasMismatch = !!loaded && !!spreadsheet && 'result' in spreadsheet && !!doc
    && (() => {
      const headers = spreadsheet.result.sheets.flatMap((item) => item.columns.map((column) => `${item.name}::${column.sourceHeader}`));
      const anchorSignatures = doc.anchors.map((anchor) => `${anchor.section}::${anchorKindLabel(anchor.kind)}::${anchor.label}`);
      return loaded.expectedHeaders.length !== headers.length || loaded.expectedHeaders.some((header) => !headers.includes(header))
        || loaded.expectedTags.length !== anchorSignatures.length || loaded.expectedTags.some((tag) => !anchorSignatures.includes(tag));
    })();
  const hasSourceRows = !!spreadsheet && 'result' in spreadsheet && spreadsheet.result.sheets.some((item) => item.rows.length > 0);
  const mappingCounts = { review: mappings.filter((item) => !item.anchor.protectedFixed && (item.status === 'needs_confirmation' || item.status === 'not_found')).length, automatic: mappings.filter((item) => item.status === 'auto_approved' || item.status === 'manual_confirmed').length, protected: mappings.filter((item) => item.anchor.protectedFixed).length, all: mappings.length };
  const visibleMappings = mappings.filter((item) => mappingFilter === 'all' || mappingFilter === 'protected' && item.anchor.protectedFixed || mappingFilter === 'review' && !item.anchor.protectedFixed && (item.status === 'needs_confirmation' || item.status === 'not_found') || mappingFilter === 'automatic' && (item.status === 'auto_approved' || item.status === 'manual_confirmed'));
  const suggestedMappings = mappings.filter((item) => !item.anchor.protectedFixed && item.status === 'needs_confirmation' && !!item.selected);

  function approveAllSuggestions() {
    setMappings((current) => current.map((item) => !item.anchor.protectedFixed && item.status === 'needs_confirmation' && item.selected ? confirmInterpretation(item, item.selected) : item));
    setMappingFilter('automatic');
  }

  function updateMappingGroup(anchorId: string, update: (mapping: InterpretationMapping) => InterpretationMapping) {
    setMappings((current) => {
      const origin = current.find((item) => item.anchor.id === anchorId);
      if (!origin) return current;
      return current.map((item) => origin.anchor.groupId && item.anchor.groupId === origin.anchor.groupId ? update(item) : item.anchor.id === anchorId ? update(item) : item);
    });
  }
  function authorizeProtected(anchorId: string) {
    const confirmed = window.confirm('Autorizar a edição deste campo protegido? A decisão será registrada na auditoria.');
    if (confirmed) setMappings((current) => current.map((mapping) => mapping.anchor.id === anchorId ? { ...mapping, protectedAuthorized: true } : mapping));
  }
  function loadMapping(id: string) {
    const mapping = mappingStorage.load(id);
    setLoaded(mapping);
    setError(mapping ? '' : 'Não foi possível carregar esse mapeamento.');
  }
  function saveMapping() {
    if (!sheet || !doc) return;
    const name = window.prompt('Nome para este mapeamento:');
    if (!name?.trim()) return;
    try {
      const saved = mappingStorage.save({ name: name.trim(), associations: mappings.map((mapping) => ({ targetField: mapping.anchor.label, anchorId: mapping.anchor.id, sourceColumn: mapping.selected?.column ?? null, sheetName: mapping.selected?.sheetName })), expectedHeaders: spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets.flatMap((item) => item.columns.map((column) => `${item.name}::${column.sourceHeader}`)) : [...sheet.headers], expectedTags: doc.anchors.map((anchor) => `${anchor.section}::${anchor.kind}::${anchor.label}`) });
      setLoaded(saved); setStored(mappingStorage.list()); setError('');
    } catch { setError('Não foi possível salvar no armazenamento local do navegador. Verifique o espaço disponível e as permissões.'); }
  }
  async function processAndAudit() {
    if (!sheet || !doc || !spreadsheet || !('file' in spreadsheet) || !document || !('file' in document)) return;
    setBusy('process'); setError(''); setAudit(null); setPreviewBlob(null); setPreviewReady(false); setAcknowledged(false);
    try {
      const buffer = await document.file.arrayBuffer();
      const result = fillInterpretedDocument(buffer, doc, mappings, spreadsheet.result.sheets, selectedRows);
      const report = createInterpretationAudit({ fillResult: result, mappings, sheets: spreadsheet.result.sheets, selectedRows, document: doc });
      setAudit(report); setPreviewBlob(result.blob);
      if (doc.fileFormat === 'txt') { setPreviewText(await result.blob.text()); setPreviewReady(true); }
      if (doc.fileFormat === 'rtf') { setPreviewText(visibleRtf(new TextDecoder('windows-1252').decode(await result.blob.arrayBuffer()))); setPreviewReady(true); }
      const identifierColumn = selectPrimaryPersonColumn(spreadsheet.result.sheets.find((item) => item.name === sheet.selectedSheet)?.columns ?? []);
      setOutputName(suggestOutputName(document.file.name, selectedData, sheet.headers, selectedRow + 1, settingsStorage.get().fileNamePattern, identifierColumn).replace(/\.docx$/i, `.${doc.fileFormat ?? 'docx'}`));
      try {
        const entry = historyStorage.record({ spreadsheetName: spreadsheet.file.name, templateName: document.file.name, totalFilled: report.filledFields.length, totalPending: report.emptyDocumentFields.length, formatExported: 'Pendente' });
        setHistoryId(entry.id);
      } catch { setError('Processamento concluído, mas o navegador não permitiu registrar metadados no histórico local.'); }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Falha ao processar os arquivos.';
      setAudit(createInterpretationAudit({ fillResult: null, mappings, sheets: spreadsheet.result.sheets, selectedRows, document: doc, processingError: message }));
      try {
        const entry = historyStorage.record({ spreadsheetName: spreadsheet.file.name, templateName: document.file.name, totalFilled: 0, totalPending: doc.fields.length, formatExported: 'Pendente' });
        setHistoryId(entry.id);
      } catch { /* the audit remains visible even if local history is unavailable */ }
    } finally { setBusy(null); }
  }
  function downloadBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement('a');
    anchor.href = url; anchor.download = name; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  const auditNeedsAcknowledgement = !!audit && (audit.emptyDocumentFields.length > 0 || audit.warnings.length > 0 || audit.errors.length > 0);
  const exportsAllowed = !!previewBlob && previewReady && !!outputName.trim() && !!audit?.valid && (!auditNeedsAcknowledgement || acknowledged);
  const outputExtension = doc?.fileFormat ?? 'docx';
  const outputFormat = outputExtension === 'docx' ? 'DOCX' : outputExtension === 'rtf' ? 'RTF' : 'TXT';
  function recordExport(format: 'DOCX' | 'TXT' | 'RTF' | 'PDF') {
    if (!historyId) return;
    try { historyStorage.updateFormat(historyId, format); }
    catch { setError('O arquivo foi baixado, mas não foi possível atualizar o histórico local.'); }
  }
  function exportDocx() {
    if (!previewBlob || !outputName || !exportsAllowed) return;
    const name = outputName.replace(/\.(docx|txt|rtf)$/i, '');
    downloadBlob(previewBlob, `${name}.${outputExtension}`);
    recordExport(outputFormat);
  }
  function exportAudit() {
    if (!audit || (auditNeedsAcknowledgement && !acknowledged)) return;
    downloadBlob(new Blob([formatAuditReportText(audit)], { type: 'text/plain;charset=utf-8' }), `${outputName.replace(/\.(docx|txt|rtf)$/i, '') || 'relatorio_auditoria'}_auditoria.txt`);
    recordExport('TXT');
  }
  async function exportPdf() {
    if (!exportRoot.current || !outputName || !exportsAllowed) return;
    setBusy('pdf'); setError('');
    try {
      await exportRenderedDocumentPdf(exportRoot.current, outputName.replace(/\.(docx|txt|rtf)$/i, '.pdf'));
      recordExport('PDF');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao exportar o PDF.'); }
    finally { setBusy(null); }
  }

  return <><Header title="Novo processamento" description="Importe os arquivos, confirme os vínculos e gere o documento individual." />
    <div className="step-indicator"><span className="step-current">01</span><span className="step-line" /><span className={sheet && doc ? 'step-current' : 'step-next'}>02</span><span>Importação · mapeamento · geração</span><span className="step-muted">Modo individual</span></div>
    <div className="import-grid">
      <section><div className="panel-title"><span className="panel-index">01</span><div><h3>Arquivo de Origem</h3><p>Planilha de dados</p></div></div>
        <div className={`dropzone ${dragging === 'sheet' ? 'dragging' : ''}`} onClick={() => sheetInput.current?.click()} onDragOver={(e) => { e.preventDefault(); setDragging('sheet'); }} onDragLeave={() => setDragging(null)} onDrop={(e) => { e.preventDefault(); setDragging(null); void handleSpreadsheet(e.dataTransfer.files[0]); }}><input ref={sheetInput} type="file" accept=".xlsx,.xls,.ods,.csv,.txt,.pdf" hidden onChange={(e) => void handleSpreadsheet(e.target.files?.[0])} />{busy === 'sheet' ? <LoaderCircle className="spin" size={24} /> : <div className="upload-icon"><Upload size={20} /></div>}<strong>Arraste sua planilha até aqui</strong><span>ou clique para selecionar um arquivo</span><div className="file-types">XLSX <i /> XLS <i /> ODS <i /> CSV <i /> TXT <i /> PDF (texto)</div></div>
        {spreadsheet && ('error' in spreadsheet ? <div className="error-box"><AlertCircle size={16} />{spreadsheet.error}</div> : <SpreadsheetDiagnostic data={spreadsheet.result} onSheet={(name) => { setBusy('sheet'); setLoaded(null); setAudit(null); setPreviewBlob(null); setPreviewReady(false); void readSourceFile(spreadsheet.file, name).then((result) => setSpreadsheet({ file: spreadsheet.file, result })).catch((cause) => setSpreadsheet({ error: cause instanceof Error ? cause.message : 'Falha ao ler a aba.' })).finally(() => setBusy(null)); }} onRemove={() => { setSpreadsheet(null); setLoaded(null); }} />)}
      </section>
      <section><div className="panel-title"><span className="panel-index green">02</span><div><h3>Documento de Destino</h3><p>Modelo Word (.docx)</p></div></div>
        <div className={`dropzone ${dragging === 'doc' ? 'dragging' : ''}`} onClick={() => docInput.current?.click()} onDragOver={(e) => { e.preventDefault(); setDragging('doc'); }} onDragLeave={() => setDragging(null)} onDrop={(e) => { e.preventDefault(); setDragging(null); void handleDocument(e.dataTransfer.files[0]); }}><input ref={docInput} type="file" accept=".docx,.txt,.rtf,.doc" hidden onChange={(e) => void handleDocument(e.target.files?.[0])} />{busy === 'doc' ? <LoaderCircle className="spin" size={24} /> : <div className="upload-icon green"><Upload size={20} /></div>}<strong>Arraste seu documento até aqui</strong><span>ou clique para selecionar um arquivo</span><div className="file-types">DOCX / TXT / RTF / DOC (legado não suportado)</div></div>
        {document && ('error' in document ? <div className="error-box"><AlertCircle size={16} />{document.error}</div> : <DocumentDiagnostic data={document.result} onRemove={() => { setDocument(null); setLoaded(null); }} />)}
      </section>
    </div>
    {sheet && doc && <>
      <section className="mapping-panel"><div className="mapping-top"><div><div className="eyebrow cyan">INTERPRETAÇÃO DETERMINÍSTICA</div><h3>Correspondência de campos</h3><p>Vínculos aprovados seguem regras explícitas; ambiguidades aguardam sua confirmação.</p></div><div className="mapping-tools"><label className="saved-select">PERFIL<select value="service-contract-generic" onChange={() => undefined}><option value="service-contract-generic">Contrato de serviços e eventos</option></select></label><label className="saved-select">MAPEAMENTO SALVO<select value={loaded?.id ?? ''} onChange={(e) => loadMapping(e.target.value)}><option value="">Nenhum</option>{stored.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div></div>
        {loaded && hasMismatch && <div className="warning-box"><AlertCircle size={16} /><span>A estrutura atual difere do mapeamento salvo. Vínculos antigos só foram aplicados quando aba e coluna continuam presentes.</span></div>}
        <div className="sheet-row-pickers">{spreadsheet && 'result' in spreadsheet && spreadsheet.result.sheets.map((item) => <label key={item.name}>{item.name} · LINHA<select value={selectedRows[item.name] ?? 0} disabled={!item.rows.length} onChange={(e) => { const rowIndex = Number(e.target.value); setSelectedRows((current) => ({ ...current, [item.name]: rowIndex })); if (item.name === sheet.selectedSheet) setSelectedRow(rowIndex); }}>{item.rows.map((_, index) => <option key={index} value={index}>Linha {index + 1}</option>)}</select></label>)}</div>
        {!mappings.length ? <div className="empty-sample">Nenhuma âncora variável foi encontrada. O texto do contrato permanece protegido.</div> : <div className="mapping-table-wrap"><div className="mapping-filters">{(['review', 'automatic', 'protected', 'all'] as const).map((filter) => <button key={filter} className={mappingFilter === filter ? 'active' : ''} onClick={() => setMappingFilter(filter)}>{filter === 'review' ? 'Revisar' : filter === 'automatic' ? 'Automáticos' : filter === 'protected' ? 'Protegidos' : 'Todos'} ({mappingCounts[filter]})</button>)}{suggestedMappings.length > 0 && <button className="approve-suggestions" onClick={approveAllSuggestions}>Aprovar todas as sugestões ({suggestedMappings.length})</button>}</div><table className="mapping-table interpretation-table"><thead><tr><th>ÂNCORA / SEÇÃO</th><th>CONFIANÇA</th><th>ORIGEM PROPOSTA</th><th>VALOR DA LINHA</th><th>ANÁLISE</th></tr></thead><tbody>{visibleMappings.map((mapping) => {
          const candidate = mapping.selected;
          const selectedSheet = candidate ? spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets.find((item) => item.name === candidate.sheetName) : undefined : undefined;
          const rawValue = candidate ? String(selectedSheet?.rows[selectedRows[candidate.sheetName] ?? 0]?.[candidate.columnKey] ?? '') : '';
          const value = candidate && mapping.transform ? transformDatePart(rawValue, mapping.transform) : rawValue;
          const choice = candidate ? `${candidate.sheetName}::${candidate.columnId}` : mapping.sourceColumns?.length ? 'composition' : '';
          const conflictValues = spreadsheet && 'result' in spreadsheet ? findValueConflicts(mapping, spreadsheet.result.sheets, selectedRows) : [];
          return <tr key={mapping.anchor.id} className={mapping.status === 'needs_confirmation' || conflictValues.length > 1 ? 'mapping-ambiguous' : ''}><td><code>{anchorDisplayLabel(mapping.anchor)}</code><small>{sectionLabel(mapping.anchor.section)} · {anchorKindLabel(mapping.anchor.kind)}{mapping.anchor.groupId && mappings.filter((item) => item.anchor.groupId === mapping.anchor.groupId).length > 1 ? ` · ${mappings.filter((item) => item.anchor.groupId === mapping.anchor.groupId).length}x no documento` : ''}</small></td><td><div className="confidence-cell"><strong>{mapping.score}</strong><div className="confidence-track"><i style={{ width: `${mapping.score}%` }} /></div><span className={`mapping-status ${mapping.status}`}>{interpretationStatusLabel(mapping.status)}</span>{conflictValues.length > 1 && <small className="incompatible-note">Valores conflitantes nas abas selecionadas.</small>}</div></td><td>{mapping.anchor.protectedFixed && <button className="confirm-source" onClick={() => mapping.protectedAuthorized ? setMappings((current) => current.map((item) => item.anchor.id === mapping.anchor.id ? { ...item, protectedAuthorized: false, selected: null, status: 'not_found' } : item)) : authorizeProtected(mapping.anchor.id)}>{mapping.protectedAuthorized ? 'Bloquear' : 'Autorizar edição'}</button>}<select disabled={mapping.anchor.protectedFixed && !mapping.protectedAuthorized} value={choice} onChange={(e) => { const next = mapping.candidates.find((item) => `${item.sheetName}::${item.columnId}` === e.target.value); updateMappingGroup(mapping.anchor.id, (item) => { const groupedCandidate = next ? item.candidates.find((candidateItem) => candidateItem.sheetName === next.sheetName && candidateItem.columnId === next.columnId) : undefined; return groupedCandidate ? { ...confirmInterpretation(item, groupedCandidate), sourceColumns: undefined, protectedAuthorized: item.protectedAuthorized } : e.target.value === 'composition' ? { ...item, status: 'manual_confirmed', decisionReason: 'Composição confirmada manualmente.' } : { ...item, selected: null, status: 'not_found' }; }); }}><option value="">Sem vínculo · manter vazio</option>{mapping.sourceColumns?.length ? <option value="composition">Composição ordenada ({mapping.sourceColumns.length} colunas)</option> : null}{mapping.candidates.map((item) => <option key={`${item.sheetName}-${item.columnId}`} value={`${item.sheetName}::${item.columnId}`}>{item.sheetName} · {item.column} · {item.score}/100</option>)}</select>{mapping.status === 'needs_confirmation' && mapping.selected && <button className="confirm-source" onClick={() => updateMappingGroup(mapping.anchor.id, (item) => item.selected ? confirmInterpretation(item, item.selected) : item)}>Confirmar</button>}{mapping.sourceColumns && <details className="composition-details"><summary>Editar colunas ({mapping.sourceColumns.length}) · {getCompositionValue(mapping, spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets : [], selectedRows) || 'vazio'}</summary><div className="composition-editor"><strong>Composição ordenada</strong>{mapping.sourceColumns.map((part, partIndex) => <div key={part.columnId}><select value={`${part.sheetName}::${part.columnId}`} onChange={(e) => { const [sheetName, columnId] = e.target.value.split('::'); const sourceSheet = spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets.find((item) => item.name === sheetName) : undefined; const column = sourceSheet?.columns.find((item) => item.id === columnId); if (!column) return; updateMappingGroup(mapping.anchor.id, (item) => { const sourceColumns = [...(item.sourceColumns ?? [])]; sourceColumns[partIndex] = { ...part, sheetName, columnId, column: column.sourceHeader, columnKey: column.header }; return { ...item, sourceColumns }; }); }}>{spreadsheet && 'result' in spreadsheet && spreadsheet.result.sheets.flatMap((source) => source.columns.map((column) => <option key={`${source.name}::${column.id}`} value={`${source.name}::${column.id}`}>{source.name}  / {column.sourceHeader}</option>))}</select><button onClick={() => updateMappingGroup(mapping.anchor.id, (item) => ({ ...item, sourceColumns: (item.sourceColumns ?? []).filter((_, index) => index !== partIndex) }))}>Remover</button></div>)}<button onClick={() => { if (!spreadsheet || !('result' in spreadsheet)) return; const available = spreadsheet.result.sheets.flatMap((source) => source.columns.map((column) => ({ sheetName: source.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, separator: ', ' }))); updateMappingGroup(mapping.anchor.id, (item) => { const usedIds = new Set((item.sourceColumns ?? []).map((part) => part.columnId)); const next = available.find((part) => !usedIds.has(part.columnId)); return next ? { ...item, sourceColumns: [...(item.sourceColumns ?? []), next] } : item; }); }}>Adicionar coluna</button><span>Prévia: {getCompositionValue(mapping, spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets : [], selectedRows) || 'vazio'}</span><button onClick={() => updateMappingGroup(mapping.anchor.id, (item) => ({ ...item, status: 'manual_confirmed', decisionReason: 'Composição confirmada manualmente.' }))}>Confirmar composição</button></div></details>}{conflictValues.length > 1 && candidate && <button className="confirm-source" onClick={() => setMappings((current) => current.map((item) => item.anchor.id === mapping.anchor.id ? confirmInterpretation(item, candidate) : item))}>Confirmar esta origem</button>}</td><td className="mapping-value">{mapping.sourceColumns?.length ? getCompositionValue(mapping, spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets : [], selectedRows) || <em>vazio</em> : candidate ? value || <em>vazio</em> : <em>aguarda vínculo</em>}</td><td><button className="why-button" onClick={() => setWhyOpen(whyOpen === mapping.anchor.id ? null : mapping.anchor.id)}>Por que?</button>{whyOpen === mapping.anchor.id && <div className="evidence-popover"><strong>{mapping.decisionReason}</strong>{(candidate?.evidences ?? mapping.candidates[0]?.evidences ?? ['Nenhuma equivalência semântica ou de formato atingiu o limite mínimo.']).map((item, index) => <span key={index}>· {item}</span>)}{conflictValues.length > 1 && conflictValues.map((item) => <span className="rejected-evidence" key={`${item.sheetName}-${item.columnId}`}>Conflito: {item.sheetName} · {item.column} = {String(spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets.find((source) => source.name === item.sheetName)?.rows[selectedRows[item.sheetName] ?? 0]?.[item.columnKey] ?? '' : '')}</span>)}{mapping.rejectedCandidates.map((item, index) => <span key={`${item.columnId}-${index}`} className="rejected-evidence">Rejeitado: {item.sheetName} · {item.column} ({item.score}/100) — {item.rejectedReasons.join(' ')}</span>)}</div>}</td></tr>;
        })}</tbody></table></div>}
        <div className="mapping-actions"><button className="secondary-button" onClick={saveMapping}><Save size={15} />Salvar Mapeamento</button><button className="primary-button" disabled={busy === 'process' || !mappings.length || !hasSourceRows} onClick={() => void processAndAudit()}>{busy === 'process' ? <LoaderCircle className="spin" size={15} /> : <CheckCircle2 size={15} />}Processar e Auditar</button></div>
      </section>
      <section className="row-panel"><div><div className="eyebrow">ABAS E ESTRUTURA DA PLANILHA</div><h3>Todos os dados de origem</h3><p>As linhas selecionadas por aba serão usadas nas correspondências correspondentes.</p></div><div className="sheet-structure-list">{spreadsheet && 'result' in spreadsheet && spreadsheet.result.sheets.map((item) => <article key={item.name}><strong>{item.name}</strong><span>Cabeçalho detectado na linha {item.headerRowIndex + 1} · {item.totalRows} linha(s) · {item.columns.length} coluna(s)</span><div className="column-list">{item.columns.map((column) => <span key={column.id}>{column.sourceHeader} · {column.profile} ({Math.round(column.profileConfidence * 100)}%)</span>)}</div></article>)}</div></section>
    </>}
    {audit && <section className="audit-panel"><div className="audit-heading"><div><div className="eyebrow cyan">ETAPA 4 · CONFERÊNCIA OBRIGATÓRIA</div><h3>Painel de Auditoria</h3><p>Resultado calculado para esta linha antes de qualquer exportação.</p></div><span className={`audit-result ${audit.valid ? 'ok' : 'failed'}`}>{audit.valid ? 'PROCESSADO' : 'COM ERROS'}</span></div>
      <div className="audit-grid"><AuditBlock title="Preenchidos com sucesso" count={audit.filledFields.length} tone="good">{audit.filledFields.map((field, index) => <div className="audit-item" key={`${field.tag}-${index}`}><code>{field.tag}</code><span>{field.sourceColumn}: {JSON.stringify(field.value)} · {field.occurrences} ocorrência(s)</span></div>)}</AuditBlock>
        <AuditBlock title="Dados da planilha não utilizados" count={audit.unusedSourceFields.length} tone="neutral">{audit.unusedSourceFields.map((item) => <div className="audit-item" key={item.column}><code>{item.column}</code><span>{JSON.stringify(item.value)}</span></div>)}</AuditBlock>
        <AuditBlock title="Campos do documento vazios" count={audit.emptyDocumentFields.length} tone="warn">{audit.emptyDocumentFields.map((item, index) => <div className="audit-item" key={`${item.tag}-${index}`}><code>{item.tag}</code><span>{item.reason === 'unmapped' ? 'Sem vínculo no mapeamento' : `Célula vazia${item.sourceColumn ? ` · ${item.sourceColumn}` : ''}`}</span></div>)}</AuditBlock>
        <AuditBlock title="Dados encontrados e origem" count={audit.interpretation?.foundData.length ?? 0} tone="good">{audit.interpretation?.foundData.map((item) => <div className="audit-item" key={item.anchorId}><code>{item.label} · {item.score}/100</code><span>{item.sheetName} / {item.column} / linha {item.rowIndex + 1}: {JSON.stringify(item.value)} · {item.evidences.join(' ')}</span></div>)}</AuditBlock>
        <AuditBlock title="Não localizados ou ambíguos" count={(audit.interpretation?.unlocated.length ?? 0) + (audit.interpretation?.ambiguous.length ?? 0)} tone="warn">{audit.interpretation?.unlocated.map((item) => <div className="audit-item" key={item.anchorId}><code>{item.label}</code><span>{item.reason === 'unconfirmed' ? 'Aguardava confirmação' : 'Nenhuma origem confiável localizada'}</span></div>)}{audit.interpretation?.ambiguous.map((item) => <div className="audit-item" key={`${item.anchorId}-candidates`}><code>{item.label}</code><span>{item.candidates.map((candidate) => `${candidate.sheetName} / ${candidate.column}: ${candidate.score}/100`).join(' · ')}</span></div>)}</AuditBlock>
        <AuditBlock title="Conflitos entre valores" count={audit.interpretation?.conflicts.length ?? 0} tone="warn">{audit.interpretation?.conflicts.map((item) => <div className="audit-item" key={item.anchorId}><code>{item.label}</code><span>{item.values.map((candidate) => `${candidate.sheetName} / ${candidate.column}: ${JSON.stringify(candidate.value)} (${candidate.score}/100)`).join(' · ')}</span></div>)}</AuditBlock>
        <AuditBlock title="Alertas e erros" count={audit.warnings.length + audit.errors.length} tone="warn">{[...audit.warnings, ...audit.errors].map((issue, index) => <div className="audit-message" key={`${issue.code}-${index}`}><strong>{issue.severity === 'error' ? 'ERRO' : 'ALERTA'} · {issue.code}</strong><span>{issue.message}</span></div>)}</AuditBlock></div>
      {auditNeedsAcknowledgement && <label className="acknowledge"><input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />Estou ciente das pendências apontadas na auditoria</label>}
      {previewBlob && <><label className="output-name">NOME DO ARQUIVO DE SAÍDA<input value={outputName} onChange={(e) => setOutputName(e.target.value)} /></label><div ref={exportRoot}>{doc?.fileFormat === 'txt' || doc?.fileFormat === 'rtf' ? <pre className="text-template-preview">{previewText}</pre> : <DocumentPreview blob={previewBlob} onReady={setPreviewReady} />}</div><div className="pdf-note"><AlertCircle size={15} /><span>O PDF será composto localmente a partir das páginas renderizadas nesta pré-visualização. É uma saída visual rasterizada e pode variar em relação ao Microsoft Word; o DOCX mantém o conteúdo editável original.</span></div><div className="export-actions"><button className="primary-button" disabled={!exportsAllowed || busy === 'pdf'} onClick={exportDocx}><Download size={15} />{outputExtension === 'docx' ? 'Baixar DOCX' : `Baixar ${outputExtension.toUpperCase()}`}</button><button className="secondary-button" disabled={!exportsAllowed || busy === 'pdf'} onClick={() => void exportPdf()}>{busy === 'pdf' ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />}Baixar PDF</button></div></>}
      {audit && <div className="export-actions"><button className="secondary-button" disabled={auditNeedsAcknowledgement && !acknowledged || busy === 'pdf'} onClick={exportAudit}><FileText size={15} />Baixar Relatório de Auditoria (.txt)</button></div>}
    </section>}
    {error && <div className="error-box process-error"><AlertCircle size={16} />{error}</div>}
    <div className="privacy-note"><LockKeyhole size={16} /><span><strong>Leitura e geração locais.</strong> Os arquivos são processados na memória deste navegador e não são enviados a servidores.</span></div>
  </>;
}

function getCompositionValue(mapping: InterpretationMapping, sheets: ParsedSpreadsheet['sheets'], selectedRows: Readonly<Record<string, number>>): string {
  const pieces = (mapping.sourceColumns ?? []).map((part) => {
    const sheet = sheets.find((item) => item.name === part.sheetName);
    const raw = String(sheet?.rows[selectedRows[part.sheetName] ?? 0]?.[part.columnKey] ?? '').trim();
    return { value: raw ? `${part.prefix ?? ''}${raw}` : '', separator: part.separator ?? ', ' };
  }).filter((part) => part.value);
  return pieces.reduce((result, part) => result ? `${result}${part.separator}${part.value}` : part.value, '');
}
function anchorKindLabel(kind: AnchorKind): string {
  return ({ bracket: 'colchetes', underscore: 'lacuna', dot_line: 'linha pontilhada', date_blank: 'data incompleta', empty_after_label: 'após rótulo', legacy_curly: 'marcador entre chaves', legacy_square: 'marcador entre colchetes' })[kind];
}

function anchorDisplayLabel(anchor: InterpretationMapping['anchor']): string {
  const normalized = anchor.label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const generic = ['numero', 'n', 'dia', 'mes', 'data', 'data limite', 'valor', 'prazo'].includes(normalized);
  const marker = anchor.sourceText || '[' + anchor.label + ']';
  return generic && anchor.precedingLabel ? anchor.precedingLabel + ' ' + marker : marker;
}
function sectionLabel(section: string): string {
  return ({ contracting_party: 'Contratante', representative: 'Representante', service_provider: 'Contratado', address_contacts: 'Endereço e contatos', bank_details: 'Dados bancários', event_details: 'Evento', payment_terms: 'Pagamento', closing_date: 'Fecho e data', signatures: 'Assinaturas', witnesses: 'Testemunhas', clauses: 'Cláusulas', general: 'Geral' } as Record<string, string>)[section] ?? 'Geral';
}

function interpretationStatusLabel(status: InterpretationMapping['status']): string {
  return ({auto_approved: 'Automático', needs_confirmation: 'Revisar', not_found: 'Sem dado', manual_confirmed: 'Confirmado'})[status];
}
function AuditBlock({ title, count, tone, children }: { title: string; count: number; tone: 'good' | 'neutral' | 'warn'; children: ReactNode }) {
  return <article className={`audit-block ${tone}`}><div className="audit-block-title"><h4>{title}</h4><strong>{count}</strong></div>{count ? <div className="audit-items">{children}</div> : <p className="audit-none">Nenhum item.</p>}</article>;
}
function FileChip({ name, onRemove }: { name: string; onRemove: () => void }) { return <div className="file-chip"><CheckCircle2 size={15} /><span title={name}>{name}</span><button onClick={onRemove} aria-label="Remover arquivo"><X size={15} /></button></div>; }
function SpreadsheetDiagnostic({ data, onSheet, onRemove }: { data: ParsedSpreadsheet; onSheet: (name: string) => void; onRemove: () => void }) {
  const active = data.sheets.find((sheet) => sheet.name === data.selectedSheet);
  return <div className="diagnostic"><FileChip name={data.fileName} onRemove={onRemove} /><div className="diagnostic-heading"><span>DIAGNÓSTICO ESTRUTURAL MULTI-ABA</span><label>ABA EM FOCO <select value={data.selectedSheet} onChange={(e) => onSheet(e.target.value)}>{data.sheetNames.map((name) => <option key={name}>{name}</option>)}</select></label></div><div className="stats-row"><div><strong>{data.sheetNames.length}</strong><span>Abas</span></div><div><strong>{data.sheets.reduce((sum, sheet) => sum + sheet.columns.length, 0)}</strong><span>Colunas analisadas</span></div><div><strong>{data.sheets.reduce((sum, sheet) => sum + sheet.totalRows, 0)}</strong><span>Linhas com dados</span></div></div><div className="sample-title">ESTRUTURA POR ABA · DETECÇÃO DE CABEÇALHO E PERFIL DOS DADOS</div><div className="sheet-structure-list">{data.sheets.map((sheet) => <article key={sheet.name}><strong>{sheet.name}</strong><span>Cabeçalho: linha {sheet.headerRowIndex + 1} · {sheet.totalRows} linha(s) de dados</span><div className="column-list">{sheet.columns.map((column) => <span key={column.id}>{column.sourceHeader} · {column.profile} ({Math.round(column.profileConfidence * 100)}%)</span>)}</div></article>)}</div>{data.duplicateColumns.length > 0 && <><div className="sample-title">CABEÇALHOS REPETIDOS ENTRE ABAS</div>{data.duplicateColumns.map((group) => <div className={group.conflict ? 'warning-box' : 'duplicate-info'} key={group.normalizedHeader}><AlertCircle size={14} /><span>{group.columns.map((column) => `${column.sheetName}: ${column.header} (${column.profile})`).join(' · ')}{group.conflict ? ' — conflito de formato detectado.' : ' — possível equivalência, requer contexto.'}</span></div>)}</>}{active && <><div className="column-list">{active.columns.map((column) => <span key={column.id}>{column.sourceHeader}</span>)}</div><div className="sample-title">AMOSTRA REAL · PRIMEIRAS 5 LINHAS DE {active.name}</div>{active.sampleRows.length ? <div className="table-scroll"><table><thead><tr>{active.headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{active.sampleRows.map((row, index) => <tr key={index}>{active.headers.map((header) => <td key={header}>{String(row[header] ?? '')}</td>)}</tr>)}</tbody></table></div> : <div className="empty-sample">Nenhuma linha de dados encontrada nesta aba.</div>}</>}</div>;
}
function DocumentDiagnostic({ data, onRemove }: { data: StructuredDocument; onRemove: () => void }) {
  const sections = [...new Set(data.blocks.map((block) => block.section))];
  return <div className="diagnostic"><FileChip name={data.fileName} onRemove={onRemove} /><div className="diagnostic-heading"><span>ESTRUTURA INTERPRETADA DO DOCX</span><span className="text-count"><FileText size={13} /> {data.blocks.length} blocos</span></div><div className="field-summary"><strong>{data.anchors.length}</strong><span>âncoras variáveis · {sections.length} seções</span></div>{data.anchors.length ? <div className="field-list">{data.anchors.map((anchor) => <div key={anchor.id}><code>{anchor.sourceText || `[${anchor.label}]`}</code><span>{anchor.section} · {anchor.kind}</span></div>)}</div> : <div className="empty-sample">Nenhuma âncora variável foi identificada. O conteúdo permanece protegido como texto fixo.</div>}<div className="sample-title">SEÇÕES E TEXTO FIXO PROTEGIDO</div><div className="field-list">{sections.map((section) => { const blocks = data.blocks.filter((block) => block.section === section); return <div key={section}><code>{section}</code><span>{blocks.length} blocos · {blocks.filter((block) => block.fixedText.length).length} com trechos fixos protegidos</span></div>; })}</div></div>;
}




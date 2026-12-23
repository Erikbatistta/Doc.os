import { AppSelect } from '../components/AppSelect';
import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronRight, Download, FileText, GitCompare, LoaderCircle, LockKeyhole, Search, Database, Save, Upload, X } from 'lucide-react';
import { AnchorKind, AuditReport, InterpretationMapping, ParsedSpreadsheet, ReaderError, SavedMapping, StructuredDocument } from '../core/types';
import { readSourceFile } from '../core/readers/textSourceReader';
import { readTemplateFile } from '../core/readers/textTemplateReader';
import { visibleRtf } from '../core/readers/textTemplateReader';
import { confirmInterpretation, findValueConflicts, interpretAnchors } from '../core/mapper/fieldMapper';
import { fillInterpretedDocument, transformDatePart } from '../core/engine/docxFiller';
import { hasCompleteMappingSet } from '../core/engine/mappingReadiness';
import { mappingStorage } from '../core/storage/mappingStorage';
import { createInterpretationAudit, formatAuditReportText } from '../core/audit/auditEngine';
import { suggestOutputName } from '../core/export/fileName';
import { exportRenderedDocumentPdf } from '../core/export/pdfExporter';
import { buildDocxExportVariants, selectDocxExportVariant } from '../core/export/docxExportVariants';
import { evaluateIndividualExport } from '../core/export/individualExportPolicy';
import { historyStorage } from '../core/storage/historyStorage';
import { settingsStorage } from '../core/storage/settingsStorage';
import { localArchiveStorage } from '../core/storage/localArchiveStorage';
import { selectPrimaryPersonColumn } from '../core/catalog/semanticDictionary';
import { DocumentPreview } from '../components/DocumentPreview';
import { Header } from '../components/layout/Header';

type LoadState<T> = { file: File; result: T } | { error: string } | null;
type MappingFilter = 'review' | 'automatic' | 'protected' | 'all';
type AuditCategoryKey = 'filled' | 'unused' | 'empty' | 'found' | 'unlocated' | 'conflicts';
interface AuditDetailRecord { key: string; label: string; details: string[] }
interface AuditCategory { key: AuditCategoryKey; title: string; tone: 'good' | 'neutral' | 'info' | 'warn' | 'danger'; icon: typeof CheckCircle2; records: AuditDetailRecord[] }
export function NewProcess({ initialSourceFile, initialTemplate }: { initialSourceFile?: File | null; initialTemplate?: { file: File; mappingId?: string; requestId: number } | null } = {}) {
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
  const [notice, setNotice] = useState('');
  const [audit, setAudit] = useState<AuditReport | null>(null);
  const [expandedAuditCategories, setExpandedAuditCategories] = useState<Set<AuditCategoryKey>>(() => new Set());
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [highlightedPreviewBlob, setHighlightedPreviewBlob] = useState<Blob | null>(null);
  const [cleanPreviewBlob, setCleanPreviewBlob] = useState<Blob | null>(null);
  const [keepOriginalHighlights, setKeepOriginalHighlights] = useState(false);
  const [previewText, setPreviewText] = useState('');
  const [previewReady, setPreviewReady] = useState(false);
  const [outputName, setOutputName] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [savedHistoryArtifact, setSavedHistoryArtifact] = useState(false);
  const exportRoot = useRef<HTMLDivElement>(null);
  const sheetInput = useRef<HTMLInputElement>(null);
  const docInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState<'sheet' | 'doc' | null>(null);

  useEffect(() => { setStored(mappingStorage.list()); }, []);
  useEffect(() => {
    if (!initialSourceFile) return;
    setLoaded(null); setMappings([]); setAudit(null); setPreviewBlob(null); setPreviewReady(false); setError('');
    void readSourceFile(initialSourceFile).then((result) => setSpreadsheet({ file: initialSourceFile, result }))
      .catch((cause) => setSpreadsheet({ error: cause instanceof Error ? cause.message : 'Falha ao ler o texto OCR como fonte de dados.' }));
  }, [initialSourceFile]);
  useEffect(() => {
    if (!initialTemplate) return;
    setBusy('doc'); setMappings([]); setError(''); setAudit(null); setPreviewBlob(null); setPreviewReady(false); setSavedHistoryArtifact(false);
    const saved = initialTemplate.mappingId ? mappingStorage.load(initialTemplate.mappingId) : null;
    setLoaded(saved);
    void readTemplateFile(initialTemplate.file)
      .then((result) => setDocument({ file: initialTemplate.file, result }))
      .catch((cause) => setDocument({ error: cause instanceof Error ? cause.message : 'Falha ao abrir o modelo salvo.' }))
      .finally(() => setBusy(null));
  }, [initialTemplate]);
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
    setAudit(null); setPreviewBlob(null); setHighlightedPreviewBlob(null); setCleanPreviewBlob(null); setPreviewText(''); setPreviewReady(false); setKeepOriginalHighlights(false); setAcknowledged(false); setHistoryId(null); setOutputName('');
  }, [spreadsheet, document, mappings, selectedRow, selectedRows]);
  useEffect(() => { if (audit) setExpandedAuditCategories(new Set()); }, [audit]);

  async function handleSpreadsheet(file?: File) {
    if (!file) return;
    setBusy('sheet'); setError(''); setLoaded(null); setMappings([]); setAudit(null); setPreviewBlob(null); setPreviewReady(false); setHistoryId(null); setAcknowledged(false);
    try { setSpreadsheet({ file, result: await readSourceFile(file) }); }
    catch (cause) { setSpreadsheet({ error: cause instanceof ReaderError ? cause.message : 'Falha inesperada ao ler a planilha.' }); }
    finally { setBusy(null); }
  }
  async function handleDocument(file?: File) {
    if (!file) return;
    setBusy('doc'); setError(''); setLoaded(null); setMappings([]); setAudit(null); setPreviewBlob(null); setPreviewReady(false); setHistoryId(null); setAcknowledged(false);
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
  const mappingReady = !!doc && hasCompleteMappingSet(doc.anchors, mappings);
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
  async function saveAsTemplate() {
    if (!document || !('file' in document) || !doc) return;
    const name = window.prompt('Nome para o modelo completo:', document.file.name.replace(/\.[^.]+$/, ''));
    if (!name?.trim()) return;
    if (!window.confirm('Será guardado o documento-base original neste navegador, sem os dados preenchidos. Continuar?')) return;
    try {
      let mappingId = loaded?.id;
      if (!mappingId && mappings.length) {
        const savedMapping = mappingStorage.save({
          name: `${name.trim()} - mapeamento`,
          associations: mappings.map((item) => ({ targetField: item.anchor.label, anchorId: item.anchor.id, sourceColumn: item.selected?.column ?? null, sheetName: item.selected?.sheetName })),
          expectedHeaders: spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets.flatMap((item) => item.columns.map((column) => `${item.name}::${column.sourceHeader}`)) : [...(sheet?.headers ?? [])],
          expectedTags: doc.anchors.map((anchor) => `${anchor.section}::${anchor.kind}::${anchor.label}`),
        });
        mappingId = savedMapping.id;
        setStored(mappingStorage.list());
      }
      await localArchiveStorage.saveTemplate({ name: name.trim(), originalFileName: document.file.name, mimeType: document.file.type, original: document.file, mappingId });
      setError(''); setNotice('Modelo completo salvo neste navegador.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível guardar o modelo. Nenhuma confirmação de salvamento foi registrada.'); }
  }
  async function saveToHistory() {
    if (!previewBlob || !audit || !historyId) return;
    if (!window.confirm('O documento contém dados da linha processada e o relatório pode conter valores auditados. Guardar ambos neste navegador?')) return;
    try {
      const extension = doc?.fileFormat ?? 'docx';
      const fileName = outputName.replace(/\.(docx|txt|rtf)$/i, '') + `.${extension}`;
      await localArchiveStorage.saveHistoryArtifact({ historyId, kind: 'document', fileName, mimeType: previewBlob.type || 'application/octet-stream', blob: previewBlob, auditReportText: formatAuditReportText(audit) });
      setSavedHistoryArtifact(true);
      setError(''); setNotice('Documento e auditoria salvos no Histórico deste navegador.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível salvar o documento no Histórico.'); }
  }
  async function processAndAudit() {
    if (!sheet || !doc || !spreadsheet || !('file' in spreadsheet) || !document || !('file' in document) || !hasCompleteMappingSet(doc.anchors, mappings)) return;
    setBusy('process'); setError(''); setNotice(''); setAudit(null); setPreviewBlob(null); setPreviewReady(false); setAcknowledged(false); setSavedHistoryArtifact(false);
    try {
      const buffer = await document.file.arrayBuffer();
      const result = fillInterpretedDocument(buffer, doc, mappings, spreadsheet.result.sheets, selectedRows);
      const variants = doc.fileFormat === 'docx'
        ? await buildDocxExportVariants(buffer, result.blob, doc.anchors, keepOriginalHighlights)
        : { highlighted: result.blob, clean: result.blob, selected: result.blob };
      const highlightedBlob = variants.highlighted;
      const cleanBlob = variants.clean;
      setHighlightedPreviewBlob(highlightedBlob);
      setCleanPreviewBlob(cleanBlob);
      setPreviewBlob(variants.selected);
      const report = createInterpretationAudit({ fillResult: result, mappings, sheets: spreadsheet.result.sheets, selectedRows, document: doc });
      setAudit(report);
      if (doc.fileFormat === 'txt') { setPreviewText(await result.blob.text()); setPreviewReady(true); }
      if (doc.fileFormat === 'rtf') { setPreviewText(visibleRtf(new TextDecoder('windows-1252').decode(await result.blob.arrayBuffer()))); setPreviewReady(true); }
      const identifierColumn = selectPrimaryPersonColumn(spreadsheet.result.sheets.find((item) => item.name === sheet.selectedSheet)?.columns ?? []);
      setOutputName(suggestOutputName(document.file.name, selectedData, sheet.headers, selectedRow + 1, settingsStorage.get().fileNamePattern, identifierColumn).replace(/\.docx$/i, `.${doc.fileFormat ?? 'docx'}`));
      try {
        const entry = historyStorage.record({ spreadsheetName: spreadsheet.file.name, templateName: document.file.name, totalFilled: report.filledFields.length, totalPending: report.emptyDocumentFields.filter((field) => !field.protectedFixed).length, formatExported: 'Pendente' });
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
  const exportGate = audit ? evaluateIndividualExport({
    report: audit,
    mappings,
    hasPreview: !!previewBlob,
    previewReady,
    outputName,
    acknowledged,
  }) : null;
  const auditNeedsAcknowledgement = exportGate?.requiresAcknowledgement ?? false;
  const auditCategories: AuditCategory[] = audit ? [
    { key: 'filled', title: 'Preenchidos com sucesso', tone: 'good', icon: CheckCircle2, records: audit.filledFields.map((field, index) => ({ key: `${field.tag}-${index}`, label: field.tag, details: [`Origem: ${field.sourceColumn}`, `Valor: ${JSON.stringify(field.value)}`, `${field.occurrences} ocorrência(s)`] })) },
    { key: 'unused', title: 'Dados da planilha não utilizados', tone: 'neutral', icon: Database, records: audit.unusedSourceFields.map((item) => ({ key: item.column, label: item.column, details: [`Valor: ${JSON.stringify(item.value)}`] })) },
    { key: 'empty', title: 'Campos do documento vazios', tone: 'warn', icon: AlertCircle, records: audit.emptyDocumentFields.filter((item) => !item.protectedFixed).map((item, index) => ({ key: `${item.tag}-${index}`, label: item.tag, details: [item.reason === 'unmapped' ? 'Motivo: sem vínculo no mapeamento' : `Motivo: célula vazia${item.sourceColumn ? ` · origem ${item.sourceColumn}` : ''}`, `${item.occurrences} ocorrência(s)`] })) },
    { key: 'found', title: 'Dados encontrados e origem', tone: 'info', icon: FileText, records: (audit.interpretation?.foundData ?? []).map((item) => ({ key: item.anchorId, label: item.label, details: [`Valor: ${JSON.stringify(item.value)}`, `Origem: ${item.sheetName} / ${item.column} / linha ${item.rowIndex + 1}`, `Confiança: ${item.score}/100`, ...item.evidences] })) },
    { key: 'unlocated', title: 'Não localizados ou ambíguos', tone: 'warn', icon: Search, records: [...(audit.interpretation?.unlocated ?? []).filter((item) => !mappings.find((mapping) => mapping.anchor.id === item.anchorId)?.anchor.protectedFixed).map((item) => ({ key: `${item.anchorId}-unlocated`, label: item.label, details: [item.reason === 'unconfirmed' ? 'Motivo: aguardava confirmação' : 'Motivo: nenhuma origem confiável localizada'] })), ...(audit.interpretation?.ambiguous ?? []).filter((item) => !mappings.find((mapping) => mapping.anchor.id === item.anchorId)?.anchor.protectedFixed).map((item) => ({ key: `${item.anchorId}-ambiguous`, label: item.label, details: item.candidates.map((candidate) => `Candidato: ${candidate.sheetName} / ${candidate.column} · confiança ${candidate.score}/100`) }))] },
    { key: 'conflicts', title: 'Conflitos entre valores', tone: 'danger', icon: GitCompare, records: (audit.interpretation?.conflicts ?? []).filter((item) => !mappings.find((mapping) => mapping.anchor.id === item.anchorId)?.anchor.protectedFixed).map((item) => ({ key: item.anchorId, label: item.label, details: item.values.map((candidate) => `${candidate.sheetName} / ${candidate.column}: ${JSON.stringify(candidate.value)} · confiança ${candidate.score}/100`) })) },
  ] : [];
  function toggleAuditCategory(key: AuditCategoryKey) {
    setExpandedAuditCategories((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  const exportsAllowed = exportGate?.canExport ?? false;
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
    if (!exportRoot.current || !outputName || !exportsAllowed || !previewReady) return;
    setBusy('pdf'); setError('');
    try {
      await exportRenderedDocumentPdf(exportRoot.current, outputName.replace(/\.(docx|txt|rtf)$/i, '.pdf'));
      recordExport('PDF');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao exportar o PDF.'); }
    finally { setBusy(null); }
  }

  return <><Header title="Novo documento" description="Importe os arquivos, confirme os vínculos e gere o documento individual." />
    <div className="step-indicator"><span className="step-current">01</span><span className="step-line" /><span className={sheet && doc ? 'step-current' : 'step-next'}>02</span><span>Importação · mapeamento · geração</span><span className="step-muted">Modo individual</span></div>
    <div className="import-grid">
      <section><div className="panel-title"><span className="panel-index">01</span><div><h3>Arquivo de Origem</h3><p>Planilha de dados</p></div></div>
        <div className={`dropzone ${dragging === 'sheet' ? 'dragging' : ''}`} onClick={() => sheetInput.current?.click()} onDragOver={(e) => { e.preventDefault(); setDragging('sheet'); }} onDragLeave={() => setDragging(null)} onDrop={(e) => { e.preventDefault(); setDragging(null); void handleSpreadsheet(e.dataTransfer.files[0]); }}><input ref={sheetInput} type="file" accept=".xlsx,.xls,.ods,.csv,.txt,.pdf" hidden onChange={(e) => void handleSpreadsheet(e.target.files?.[0])} />{busy === 'sheet' ? <LoaderCircle className="spin" size={24} /> : <div className="upload-icon"><Upload size={20} /></div>}<strong>Arraste sua planilha até aqui</strong><span>ou clique para selecionar um arquivo</span><div className="file-types">XLSX <i /> XLS <i /> ODS <i /> CSV <i /> TXT <i /> PDF (texto)</div></div>
        {spreadsheet && ('error' in spreadsheet ? <div className="error-box"><AlertCircle size={16} />{spreadsheet.error}</div> : <SpreadsheetDiagnostic data={spreadsheet.result} onSheet={(name) => { setBusy('sheet'); setLoaded(null); setMappings([]); setAudit(null); setPreviewBlob(null); setPreviewReady(false); void readSourceFile(spreadsheet.file, name).then((result) => setSpreadsheet({ file: spreadsheet.file, result })).catch((cause) => setSpreadsheet({ error: cause instanceof Error ? cause.message : 'Falha ao ler a aba.' })).finally(() => setBusy(null)); }} onRemove={() => { setSpreadsheet(null); setLoaded(null); }} />)}
      </section>
      <section><div className="panel-title"><span className="panel-index green">02</span><div><h3>Documento de Destino</h3><p>Modelo Word (.docx)</p></div></div>
        <div className={`dropzone ${dragging === 'doc' ? 'dragging' : ''}`} onClick={() => docInput.current?.click()} onDragOver={(e) => { e.preventDefault(); setDragging('doc'); }} onDragLeave={() => setDragging(null)} onDrop={(e) => { e.preventDefault(); setDragging(null); void handleDocument(e.dataTransfer.files[0]); }}><input ref={docInput} type="file" accept=".docx,.txt,.rtf,.doc" hidden onChange={(e) => void handleDocument(e.target.files?.[0])} />{busy === 'doc' ? <LoaderCircle className="spin" size={24} /> : <div className="upload-icon green"><Upload size={20} /></div>}<strong>Arraste seu documento até aqui</strong><span>ou clique para selecionar um arquivo</span><div className="file-types">DOCX / TXT / RTF / DOC (legado não suportado)</div></div>
        {document && ('error' in document ? <div className="error-box"><AlertCircle size={16} />{document.error}</div> : <DocumentDiagnostic data={document.result} onRemove={() => { setDocument(null); setLoaded(null); }} />)}
      </section>
    </div>
    {sheet && doc && <>
      <section className="generate-card"><div><div className="eyebrow cyan">GERAÇÃO DO DOCUMENTO</div><h3>Pronto para gerar</h3><p>As correspondências seguras serão aplicadas automaticamente. Você pode revisar detalhes se necessário.</p>{!mappingReady && <small role="status">Aguarde a interpretação das âncoras do documento.</small>}</div>{sheet.rows.length > 1 && <label className="record-picker">Registro da linha<AppSelect value={selectedRow} onChange={(event) => { const row = Number(event.target.value); setSelectedRow(row); setSelectedRows((current) => ({ ...current, [sheet.selectedSheet]: row })); }}>{sheet.rows.map((_, index) => <option key={index} value={index}>Linha {index + 1}</option>)}</AppSelect></label>}<button className="primary-button generate-main-button" disabled={busy !== null || !hasSourceRows || !mappingReady} onClick={() => void processAndAudit()}>{busy === 'process' ? <LoaderCircle className="spin" size={17} /> : <CheckCircle2 size={17} />}Gerar documento</button></section>
      <details className="advanced-flow"><summary>Revisar correspondências e estrutura ({mappingCounts.review} pendente(s))</summary>      <section className="mapping-panel"><div className="mapping-top"><div><div className="eyebrow cyan">INTERPRETAÇÃO DETERMINÍSTICA</div><h3>Correspondência de campos</h3><p>Vínculos aprovados seguem regras explícitas; ambiguidades aguardam sua confirmação.</p></div><div className="mapping-tools"><label className="saved-select">PERFIL<AppSelect value="service-contract-generic" onChange={() => undefined}><option value="service-contract-generic">Contrato de serviços e eventos</option></AppSelect></label><label className="saved-select">MAPEAMENTO SALVO<AppSelect value={loaded?.id ?? ''} onChange={(e) => loadMapping(e.target.value)}><option value="">Nenhum</option>{stored.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</AppSelect></label></div></div>
        {loaded && hasMismatch && <div className="warning-box"><AlertCircle size={16} /><span>A estrutura atual difere do mapeamento salvo. Vínculos antigos só foram aplicados quando aba e coluna continuam presentes.</span></div>}
        <div className="sheet-row-pickers">{spreadsheet && 'result' in spreadsheet && spreadsheet.result.sheets.map((item) => <label key={item.name}>{item.name} · LINHA<AppSelect value={selectedRows[item.name] ?? 0} disabled={!item.rows.length} onChange={(e) => { const rowIndex = Number(e.target.value); setSelectedRows((current) => ({ ...current, [item.name]: rowIndex })); if (item.name === sheet.selectedSheet) setSelectedRow(rowIndex); }}>{item.rows.map((_, index) => <option key={index} value={index}>Linha {index + 1}</option>)}</AppSelect></label>)}</div>
        {!mappings.length ? <div className="empty-sample">Nenhuma âncora variável foi encontrada. O texto do contrato permanece protegido.</div> : <div className="mapping-table-wrap"><div className="mapping-filters">{(['review', 'automatic', 'protected', 'all'] as const).map((filter) => <button key={filter} className={mappingFilter === filter ? 'active' : ''} onClick={() => setMappingFilter(filter)}>{filter === 'review' ? 'Revisar' : filter === 'automatic' ? 'Automáticos' : filter === 'protected' ? 'Protegidos' : 'Todos'} ({mappingCounts[filter]})</button>)}{suggestedMappings.length > 0 && <button className="approve-suggestions" onClick={approveAllSuggestions}>Aprovar todas as sugestões ({suggestedMappings.length})</button>}</div><table className="mapping-table interpretation-table"><thead><tr><th>ÂNCORA / SEÇÃO</th><th>CONFIANÇA</th><th>ORIGEM PROPOSTA</th><th>VALOR DA LINHA</th><th>ANÁLISE</th></tr></thead><tbody>{visibleMappings.map((mapping) => {
          const candidate = mapping.selected;
          const selectedSheet = candidate ? spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets.find((item) => item.name === candidate.sheetName) : undefined : undefined;
          const rawValue = candidate ? String(selectedSheet?.rows[selectedRows[candidate.sheetName] ?? 0]?.[candidate.columnKey] ?? '') : '';
          const value = candidate && mapping.transform ? transformDatePart(rawValue, mapping.transform) : rawValue;
          const choice = candidate ? `${candidate.sheetName}::${candidate.columnId}` : mapping.sourceColumns?.length ? 'composition' : '';
          const conflictValues = spreadsheet && 'result' in spreadsheet ? findValueConflicts(mapping, spreadsheet.result.sheets, selectedRows) : [];
          return <tr key={mapping.anchor.id} className={mapping.status === 'needs_confirmation' || conflictValues.length > 1 ? 'mapping-ambiguous' : ''}><td><code>{anchorDisplayLabel(mapping.anchor)}</code><small>{sectionLabel(mapping.anchor.section)} · {anchorKindLabel(mapping.anchor.kind)}{mapping.anchor.groupId && mappings.filter((item) => item.anchor.groupId === mapping.anchor.groupId).length > 1 ? ` · ${mappings.filter((item) => item.anchor.groupId === mapping.anchor.groupId).length}x no documento` : ''}</small></td><td><div className="confidence-cell"><strong>{mapping.score}</strong><div className="confidence-track"><i style={{ width: `${mapping.score}%` }} /></div><span className={`mapping-status ${mapping.status}`}>{interpretationStatusLabel(mapping.status)}</span>{conflictValues.length > 1 && <small className="incompatible-note">Valores conflitantes nas abas selecionadas.</small>}</div></td><td>{mapping.anchor.protectedFixed && <button className="confirm-source" onClick={() => mapping.protectedAuthorized ? setMappings((current) => current.map((item) => item.anchor.id === mapping.anchor.id ? { ...item, protectedAuthorized: false, selected: null, status: 'not_found' } : item)) : authorizeProtected(mapping.anchor.id)}>{mapping.protectedAuthorized ? 'Bloquear' : 'Autorizar edição'}</button>}<AppSelect disabled={mapping.anchor.protectedFixed && !mapping.protectedAuthorized} value={choice} onChange={(e) => { const next = mapping.candidates.find((item) => `${item.sheetName}::${item.columnId}` === e.target.value); updateMappingGroup(mapping.anchor.id, (item) => { const groupedCandidate = next ? item.candidates.find((candidateItem) => candidateItem.sheetName === next.sheetName && candidateItem.columnId === next.columnId) : undefined; return groupedCandidate ? { ...confirmInterpretation(item, groupedCandidate), sourceColumns: undefined, protectedAuthorized: item.protectedAuthorized } : e.target.value === 'composition' ? { ...item, status: 'manual_confirmed', decisionReason: 'Composição confirmada manualmente.' } : { ...item, selected: null, status: 'not_found' }; }); }}><option value="">Sem vínculo · manter vazio</option>{mapping.sourceColumns?.length ? <option value="composition">Composição ordenada ({mapping.sourceColumns.length} colunas)</option> : null}{mapping.candidates.map((item) => <option key={`${item.sheetName}-${item.columnId}`} value={`${item.sheetName}::${item.columnId}`}>{item.sheetName} · {item.column} · {item.score}/100</option>)}</AppSelect>{mapping.status === 'needs_confirmation' && mapping.selected && <button className="confirm-source" onClick={() => updateMappingGroup(mapping.anchor.id, (item) => item.selected ? confirmInterpretation(item, item.selected) : item)}>Confirmar</button>}{mapping.sourceColumns && <details className="composition-details"><summary>Editar colunas ({mapping.sourceColumns.length}) · {getCompositionValue(mapping, spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets : [], selectedRows) || 'vazio'}</summary><div className="composition-editor"><strong>Composição ordenada</strong>{mapping.sourceColumns.map((part, partIndex) => <div key={part.columnId}><AppSelect value={`${part.sheetName}::${part.columnId}`} onChange={(e) => { const [sheetName, columnId] = e.target.value.split('::'); const sourceSheet = spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets.find((item) => item.name === sheetName) : undefined; const column = sourceSheet?.columns.find((item) => item.id === columnId); if (!column) return; updateMappingGroup(mapping.anchor.id, (item) => { const sourceColumns = [...(item.sourceColumns ?? [])]; sourceColumns[partIndex] = { ...part, sheetName, columnId, column: column.sourceHeader, columnKey: column.header }; return { ...item, sourceColumns }; }); }}>{spreadsheet && 'result' in spreadsheet && spreadsheet.result.sheets.flatMap((source) => source.columns.map((column) => <option key={`${source.name}::${column.id}`} value={`${source.name}::${column.id}`}>{source.name}  / {column.sourceHeader}</option>))}</AppSelect><button onClick={() => updateMappingGroup(mapping.anchor.id, (item) => ({ ...item, sourceColumns: (item.sourceColumns ?? []).filter((_, index) => index !== partIndex) }))}>Remover</button></div>)}<button onClick={() => { if (!spreadsheet || !('result' in spreadsheet)) return; const available = spreadsheet.result.sheets.flatMap((source) => source.columns.map((column) => ({ sheetName: source.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, separator: ', ' }))); updateMappingGroup(mapping.anchor.id, (item) => { const usedIds = new Set((item.sourceColumns ?? []).map((part) => part.columnId)); const next = available.find((part) => !usedIds.has(part.columnId)); return next ? { ...item, sourceColumns: [...(item.sourceColumns ?? []), next] } : item; }); }}>Adicionar coluna</button><span>Prévia: {getCompositionValue(mapping, spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets : [], selectedRows) || 'vazio'}</span><button onClick={() => updateMappingGroup(mapping.anchor.id, (item) => ({ ...item, status: 'manual_confirmed', decisionReason: 'Composição confirmada manualmente.' }))}>Confirmar composição</button></div></details>}{conflictValues.length > 1 && candidate && <button className="confirm-source" onClick={() => setMappings((current) => current.map((item) => item.anchor.id === mapping.anchor.id ? confirmInterpretation(item, candidate) : item))}>Confirmar esta origem</button>}</td><td className="mapping-value">{mapping.sourceColumns?.length ? getCompositionValue(mapping, spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets : [], selectedRows) || <em>vazio</em> : candidate ? value || <em>vazio</em> : <em>aguarda vínculo</em>}</td><td><button className="why-button" onClick={() => setWhyOpen(whyOpen === mapping.anchor.id ? null : mapping.anchor.id)}>Por que?</button>{whyOpen === mapping.anchor.id && <div className="evidence-popover"><strong>{mapping.decisionReason}</strong>{(candidate?.evidences ?? mapping.candidates[0]?.evidences ?? ['Nenhuma equivalência semântica ou de formato atingiu o limite mínimo.']).map((item, index) => <span key={index}>· {item}</span>)}{conflictValues.length > 1 && conflictValues.map((item) => <span className="rejected-evidence" key={`${item.sheetName}-${item.columnId}`}>Conflito: {item.sheetName} · {item.column} = {String(spreadsheet && 'result' in spreadsheet ? spreadsheet.result.sheets.find((source) => source.name === item.sheetName)?.rows[selectedRows[item.sheetName] ?? 0]?.[item.columnKey] ?? '' : '')}</span>)}{mapping.rejectedCandidates.map((item, index) => <span key={`${item.columnId}-${index}`} className="rejected-evidence">Rejeitado: {item.sheetName} · {item.column} ({item.score}/100) — {item.rejectedReasons.join(' ')}</span>)}</div>}</td></tr>;
        })}</tbody></table></div>}
        <div className="mapping-actions"><button className="secondary-button" onClick={saveMapping}><Save size={15} />Salvar Mapeamento</button></div>
      </section>
      <section className="row-panel"><div><div className="eyebrow">ABAS E ESTRUTURA DA PLANILHA</div><h3>Todos os dados de origem</h3><p>As linhas selecionadas por aba serão usadas nas correspondências correspondentes.</p></div><div className="sheet-structure-list">{spreadsheet && 'result' in spreadsheet && spreadsheet.result.sheets.map((item) => <article key={item.name}><strong>{item.name}</strong><span>Cabeçalho detectado na linha {item.headerRowIndex + 1} · {item.totalRows} linha(s) · {item.columns.length} coluna(s)</span><div className="column-list">{item.columns.map((column) => <span key={column.id}>{column.sourceHeader} · {column.profile} ({Math.round(column.profileConfidence * 100)}%)</span>)}</div></article>)}</div></section>
      </details>
    </>}
    {audit && <section className="audit-panel"><div className="audit-heading"><div><div className="eyebrow cyan">ETAPA 4 · CONFERÊNCIA OBRIGATÓRIA</div><h3>Painel de Auditoria</h3><p>Resultado calculado para esta linha antes de qualquer exportação.</p></div><span className={`audit-result ${audit.valid ? 'ok' : 'failed'}`}>{audit.valid ? 'PROCESSADO' : 'COM ERROS'}</span></div>
      <div className="audit-filter-grid" role="group" aria-label="Categorias da auditoria">{auditCategories.map((category) => { const Icon = category.icon; const expanded = expandedAuditCategories.has(category.key); return <section className={`audit-accordion ${category.tone} ${expanded ? 'expanded' : ''}`} key={category.key}><button type="button" className="audit-filter-card" aria-expanded={expanded} onClick={() => toggleAuditCategory(category.key)}><span className="audit-filter-icon"><Icon size={22} /></span><span className="audit-filter-title">{category.title}</span><strong className="audit-filter-count">{category.records.length}</strong><ChevronRight className="audit-filter-indicator" size={17} aria-hidden="true" /></button>{expanded && <div className={`audit-details ${category.tone}`} aria-live="polite">{category.records.length ? <div className="audit-detail-list">{category.records.map((record) => <article className="audit-detail-record" key={record.key}><h5>{record.label}</h5><div>{record.details.map((detail, index) => <p className={detail.startsWith('Valor:') ? 'audit-value-line' : 'audit-meta-line'} key={`${record.key}-${index}`}>{detail}</p>)}</div></article>)}</div> : <div className="audit-empty-state"><CheckCircle2 size={22} /><strong>Nenhum item nesta categoria</strong><p>Não há detalhes para exibir.</p></div>}</div>}</section>; })}</div>
      {audit.emptyDocumentFields.some((field) => field.protectedFixed) && <p className="protected-audit-note">{audit.emptyDocumentFields.filter((field) => field.protectedFixed).length} campo(s) protegido(s) foram preservados sem alteração.</p>}
      {(audit.warnings.length > 0 || audit.errors.length > 0) && <details className="audit-technical-issues"><summary>Alertas e erros do processamento <span>{audit.warnings.length + audit.errors.length}</span></summary><div>{[...audit.warnings, ...audit.errors].map((issue, index) => <article className={`audit-message ${issue.severity === 'error' ? 'error' : ''}`} key={`${issue.code}-${index}`}><strong>{issue.severity === 'error' ? 'ERRO' : 'ALERTA'} · {issue.code}</strong><p>{issue.message}</p></article>)}</div></details>}
      {auditNeedsAcknowledgement && <label className="acknowledge"><input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />Estou ciente das pendências apontadas na auditoria</label>}
      {previewBlob && <><label className="output-name">NOME DO ARQUIVO DE SAÍDA<input value={outputName} onChange={(e) => setOutputName(e.target.value)} /></label>{doc?.fileFormat === 'docx' && <label className="highlight-export-option"><input type="checkbox" checked={keepOriginalHighlights} onChange={(event) => { const keep = event.target.checked; setKeepOriginalHighlights(keep); if (highlightedPreviewBlob && cleanPreviewBlob) setPreviewBlob(selectDocxExportVariant({ highlighted: highlightedPreviewBlob, clean: cleanPreviewBlob }, keep)); setPreviewReady(false); }} />Manter destaques originais do documento</label>}<div ref={exportRoot}>{doc?.fileFormat === 'txt' || doc?.fileFormat === 'rtf' ? <pre className="text-template-preview">{previewText}</pre> : <DocumentPreview blob={previewBlob} onReady={setPreviewReady} />}</div><div className="pdf-note"><AlertCircle size={15} /><span>O PDF será composto localmente a partir de todas as páginas da pré-visualização. É uma saída visual rasterizada e pode variar em relação ao Microsoft Word; o DOCX mantém o conteúdo editável original.</span></div><div className="export-actions"><button className="primary-button" disabled={!exportsAllowed || busy === 'pdf'} onClick={exportDocx}><Download size={15} />{outputExtension === 'docx' ? 'Baixar DOCX' : `Baixar ${outputExtension.toUpperCase()}`}</button><button className="secondary-button" disabled={!exportsAllowed || !previewReady || busy === 'pdf'} onClick={() => void exportPdf()}>{busy === 'pdf' ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />}Baixar PDF</button>{!previewReady && <small className="export-block-reason">A pré-visualização ainda não está pronta para gerar o PDF. O DOCX continua disponível quando a auditoria liberar.</small>}</div>{!exportsAllowed && exportGate && <div className="error-box export-block-reason" role="status"><AlertCircle size={16} /><span>{exportGate.reasons.join(' ')}</span></div>}</>}
      {previewBlob && <div className="optional-actions"><button className="secondary-button" onClick={() => void saveAsTemplate()}><Save size={15} />Salvar como modelo</button><button className="secondary-button" disabled={savedHistoryArtifact} onClick={() => void saveToHistory()}>{savedHistoryArtifact ? <CheckCircle2 size={15} /> : <Save size={15} />}{savedHistoryArtifact ? 'Salvo no Histórico' : 'Salvar documento no Histórico'}</button></div>}
      {audit && <div className="export-actions"><button className="secondary-button" disabled={auditNeedsAcknowledgement && !acknowledged || busy === 'pdf'} onClick={exportAudit}><FileText size={15} />Baixar Relatório de Auditoria (.txt)</button></div>}
    </section>}
    {notice && <div className="success-box" role="status"><CheckCircle2 size={16} />{notice}</div>}{error && <div className="error-box process-error"><AlertCircle size={16} />{error}</div>}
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
function FileChip({ name, onRemove }: { name: string; onRemove: () => void }) { return <div className="file-chip"><CheckCircle2 size={15} /><span title={name}>{name}</span><button onClick={onRemove} aria-label="Remover arquivo"><X size={15} /></button></div>; }
function SpreadsheetDiagnostic({ data, onSheet, onRemove }: { data: ParsedSpreadsheet; onSheet: (name: string) => void; onRemove: () => void }) {
  const active = data.sheets.find((sheet) => sheet.name === data.selectedSheet);
  return <div className="diagnostic"><FileChip name={data.fileName} onRemove={onRemove} /><div className="diagnostic-heading"><span>DIAGNÓSTICO ESTRUTURAL MULTI-ABA</span><label>ABA EM FOCO <AppSelect value={data.selectedSheet} onChange={(e) => onSheet(e.target.value)}>{data.sheetNames.map((name) => <option key={name}>{name}</option>)}</AppSelect></label></div><div className="stats-row"><div><strong>{data.sheetNames.length}</strong><span>Abas</span></div><div><strong>{data.sheets.reduce((sum, sheet) => sum + sheet.columns.length, 0)}</strong><span>Colunas analisadas</span></div><div><strong>{data.sheets.reduce((sum, sheet) => sum + sheet.totalRows, 0)}</strong><span>Linhas com dados</span></div></div><div className="sample-title">ESTRUTURA POR ABA · DETECÇÃO DE CABEÇALHO E PERFIL DOS DADOS</div><div className="sheet-structure-list">{data.sheets.map((sheet) => <article key={sheet.name}><strong>{sheet.name}</strong><span>Cabeçalho: linha {sheet.headerRowIndex + 1} · {sheet.totalRows} linha(s) de dados</span><div className="column-list">{sheet.columns.map((column) => <span key={column.id}>{column.sourceHeader} · {column.profile} ({Math.round(column.profileConfidence * 100)}%)</span>)}</div></article>)}</div>{data.duplicateColumns.length > 0 && <><div className="sample-title">CABEÇALHOS REPETIDOS ENTRE ABAS</div>{data.duplicateColumns.map((group) => <div className={group.conflict ? 'warning-box' : 'duplicate-info'} key={group.normalizedHeader}><AlertCircle size={14} /><span>{group.columns.map((column) => `${column.sheetName}: ${column.header} (${column.profile})`).join(' · ')}{group.conflict ? ' — conflito de formato detectado.' : ' — possível equivalência, requer contexto.'}</span></div>)}</>}{active && <><div className="column-list">{active.columns.map((column) => <span key={column.id}>{column.sourceHeader}</span>)}</div><div className="sample-title">AMOSTRA REAL · PRIMEIRAS 5 LINHAS DE {active.name}</div>{active.sampleRows.length ? <div className="table-scroll"><table><thead><tr>{active.headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{active.sampleRows.map((row, index) => <tr key={index}>{active.headers.map((header) => <td key={header}>{String(row[header] ?? '')}</td>)}</tr>)}</tbody></table></div> : <div className="empty-sample">Nenhuma linha de dados encontrada nesta aba.</div>}</>}</div>;
}
function DocumentDiagnostic({ data, onRemove }: { data: StructuredDocument; onRemove: () => void }) {
  const sections = [...new Set(data.blocks.map((block) => block.section))];
  return <div className="diagnostic"><FileChip name={data.fileName} onRemove={onRemove} /><div className="diagnostic-heading"><span>ESTRUTURA INTERPRETADA DO DOCX</span><span className="text-count"><FileText size={13} /> {data.blocks.length} blocos</span></div><div className="field-summary"><strong>{data.anchors.length}</strong><span>âncoras variáveis · {sections.length} seções</span></div>{data.anchors.length ? <div className="field-list">{data.anchors.map((anchor) => <div key={anchor.id}><code>{anchor.sourceText || `[${anchor.label}]`}</code><span>{anchor.section} · {anchor.kind}</span></div>)}</div> : <div className="empty-sample">Nenhuma âncora variável foi identificada. O conteúdo permanece protegido como texto fixo.</div>}<div className="sample-title">SEÇÕES E TEXTO FIXO PROTEGIDO</div><div className="field-list">{sections.map((section) => { const blocks = data.blocks.filter((block) => block.section === section); return <div key={section}><code>{section}</code><span>{blocks.length} blocos · {blocks.filter((block) => block.fixedText.length).length} com trechos fixos protegidos</span></div>; })}</div></div>;
}




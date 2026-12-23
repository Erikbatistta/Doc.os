import JSZip from 'jszip';
import { createInterpretationAudit, formatAuditReportText } from '../audit/auditEngine';
import { fillInterpretedDocument } from './docxFiller';
import { AuditReport, InterpretationMapping, SpreadsheetSheet, StructuredDocument } from '../types';

export interface BatchItem {
  rowIndex: number;
  fileName: string;
  docxBuffer: ArrayBuffer | null;
  auditReport: AuditReport;
  status: 'ready' | 'needs_review';
  error?: string;
}
export interface BatchResult {
  items: BatchItem[];
  summary: { total: number; ready: number; needsReview: number; errors: number };
  consolidatedReportText: string;
}
export interface BatchProcessorInput {
  originalBuffer: ArrayBuffer;
  document: StructuredDocument;
  mappings: readonly InterpretationMapping[];
  sheets: readonly SpreadsheetSheet[];
  selectedSheet: string;
  rowIndices: readonly number[];
  identifierColumn: string;
  fileNamePattern?: string;
  onProgress?: (completed: number, total: number) => void;
}

function sanitizeFileName(value: string): string {
  return value.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').replace(/\s+/g, '_').slice(0, 120) || 'documento';
}
function uniqueName(base: string, used: Set<string>, extension: string): string {
  const suffix = `.${extension}`;
  const stem = base.toLocaleLowerCase().endsWith(suffix.toLocaleLowerCase()) ? base.slice(0, -suffix.length) : base;
  let name = `${sanitizeFileName(stem)}${suffix}`;
  let sequence = 2;
  while (used.has(name.toLocaleLowerCase())) name = `${sanitizeFileName(stem)}_${sequence++}${suffix}`;
  used.add(name.toLocaleLowerCase());
  return name;
}

export async function processBatch(input: BatchProcessorInput): Promise<BatchResult> {
  const targetSheet = input.sheets.find((sheet) => sheet.name === input.selectedSheet);
  if (!targetSheet) throw new Error(`A aba selecionada "${input.selectedSheet}" não existe.`);
  const usedNames = new Set<string>();
  const items: BatchItem[] = [];
  const rows = [...new Set(input.rowIndices)].filter((index) => index >= 0 && index < targetSheet.rows.length);
  for (const [index, rowIndex] of rows.entries()) {
    const row = targetSheet.rows[rowIndex];
    const identifier = String(row[input.identifierColumn] ?? '').trim() || `linha_${rowIndex + 1}`;
    const base = (input.fileNamePattern?.trim() || '{column}_{template}').replace(/\{template\}/g, input.document.fileName.replace(/\.(docx|txt|rtf)$/i, '')).replace(/\{column\}/g, identifier).replace(/\{row\}/g, String(rowIndex + 1));
    const extension = input.document.fileFormat ?? 'docx';
    const fileName = uniqueName(base, usedNames, extension);
    const selectedRows = Object.fromEntries(input.sheets.map((sheet) => [sheet.name, Math.min(rowIndex, Math.max(0, sheet.rows.length - 1))]));
    try {
      const fillResult = fillInterpretedDocument(input.originalBuffer.slice(0), input.document, input.mappings, input.sheets, selectedRows);
      const auditReport = createInterpretationAudit({ fillResult, mappings: input.mappings, sheets: input.sheets, selectedRows, document: input.document });
      const docxBuffer = await fillResult.blob.arrayBuffer();
      const editableEmpty = auditReport.emptyDocumentFields.some((field) => !field.protectedFixed);
      const unresolvedConflict = (auditReport.interpretation?.conflicts ?? []).some((conflict) => {
        const mapping = input.mappings.find((item) => item.anchor.id === conflict.anchorId);
        return !mapping || mapping.status !== 'manual_confirmed' || !mapping.selected;
      });
      const relevantWarning = auditReport.warnings.some((warning) => {
        if (warning.code === 'PROTECTED_FIELD_AUTHORIZED') return false;
        if (warning.code === 'CONFLICTING_SOURCE_VALUES' && !unresolvedConflict) return false;
        if (warning.code === 'AMBIGUOUS_MATCH') {
          const protectedOnly = input.mappings.some((mapping) => mapping.anchor.protectedFixed
            && warning.message.includes(`“${mapping.anchor.label}”`)
            && input.mappings.filter((candidate) => candidate.anchor.label === mapping.anchor.label).every((candidate) => candidate.anchor.protectedFixed));
          if (protectedOnly) return false;
        }
        return true;
      });
      const status = auditReport.valid && auditReport.errors.length === 0 && !editableEmpty && !unresolvedConflict && !relevantWarning ? 'ready' : 'needs_review';
      items.push({ rowIndex, fileName, docxBuffer, auditReport, status });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Falha ao preencher o documento.';
      const auditReport = createInterpretationAudit({ fillResult: null, mappings: input.mappings, sheets: input.sheets, selectedRows, document: input.document, processingError: message });
      items.push({ rowIndex, fileName, docxBuffer: null, auditReport, status: 'needs_review', error: message });
    }
    input.onProgress?.(index + 1, rows.length);
  }
  const ready = items.filter((item) => item.status === 'ready').length;
  const errors = items.filter((item) => item.auditReport.errors.length > 0).length;
  const consolidatedReportText = [
    'DOC.OS — RELATÓRIO CONSOLIDADO DO LOTE',
    `Documentos: ${items.length} | Prontos: ${ready} | Requerem revisão: ${items.length - ready} | Erros: ${errors}`,
    ...items.map((item) => `\n${'='.repeat(72)}\nREGISTRO ${item.rowIndex + 1} · ${item.fileName} · ${item.status.toUpperCase()}\n${'='.repeat(72)}\n${formatAuditReportText(item.auditReport)}`),
  ].join('\n');
  return { items, summary: { total: items.length, ready, needsReview: items.length - ready, errors }, consolidatedReportText };
}

export async function buildBatchZip(batchResult: BatchResult, includeAuditReport: boolean): Promise<Blob> {
  const zip = new JSZip();
  for (const item of batchResult.items) if (item.docxBuffer && item.auditReport.valid) zip.file(item.fileName, item.docxBuffer);
  if (includeAuditReport) zip.file('RELATORIO_AUDITORIA_LOTE.txt', batchResult.consolidatedReportText);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import { processBatch } from '../engine/batchProcessor';
import { SpreadsheetSheet, StructuredDocument } from '../types';

function sourceSheet(values: string[]): SpreadsheetSheet {
  const column = { id: 'People::0', header: 'Nome', sourceHeader: 'Nome', index: 0, profile: 'name' as const, profileConfidence: 1, nonEmptyCount: values.length };
  return { name: 'People', headerRowIndex: 0, headers: ['Nome'], columns: [column], rows: values.map((Nome) => ({ Nome })), sampleRows: [], totalRows: values.length };
}
function template(hasAnchor: boolean): { document: StructuredDocument; buffer: ArrayBuffer } {
  const marker = '{{CPF}}'; const zip = new PizZip();
  zip.file('word/document.xml', `<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>${hasAnchor ? marker : 'Documento'}</w:t></w:r></w:p></w:body></w:document>`);
  const anchors = hasAnchor ? [{ id: 'cpf', label: 'CPF', sourceText: marker, kind: 'legacy_curly' as const, section: 'service_provider' as const, xmlPart: 'word/document.xml', paragraphIndex: 0, start: 0, end: marker.length, insertion: false, protectedFixed: false }] : [];
  return { document: { fileName: 'Contrato.docx', fileFormat: 'docx', text: marker, fields: [], anchors, blocks: [] }, buffer: zip.generate({ type: 'arraybuffer' }) };
}

describe('batchProcessor', () => {
  it('gera um documento por linha e torna nomes seguros e únicos', async () => {
    const source = sourceSheet(['A/B', 'A/B']); const input = template(false);
    const result = await processBatch({ originalBuffer: input.buffer, document: input.document, mappings: [], sheets: [source], selectedSheet: 'People', rowIndices: [0, 1], identifierColumn: 'Nome', fileNamePattern: '{template}_{column}' });
    expect(result.items.map((item) => item.fileName)).toEqual(['Contrato_A_B.docx', 'Contrato_A_B_2.docx']);
    expect(result.items.every((item) => item.docxBuffer instanceof ArrayBuffer)).toBe(true);
    expect(result.summary).toEqual({ total: 2, ready: 2, needsReview: 0, errors: 0 });
  });

  it('marca registros com campos sem origem como requerem revisão e mantém o detalhe', async () => {
    const source = sourceSheet(['Pessoa A']); const input = template(true);
    const result = await processBatch({ originalBuffer: input.buffer, document: input.document, mappings: [{ anchor: input.document.anchors[0]!, semanticKey: 'cpf', status: 'not_found', score: 0, selected: null, candidates: [], rejectedCandidates: [], decisionReason: 'Sem origem.' }], sheets: [source], selectedSheet: 'People', rowIndices: [0], identifierColumn: 'Nome', fileNamePattern: '{template}_{row}' });
    expect(result.items[0]?.status).toBe('needs_review');
    expect(result.items[0]?.auditReport.emptyDocumentFields[0]?.tag).toBe('{{CPF}}');
    expect(result.consolidatedReportText).toContain('REGISTRO 1');
  });
});

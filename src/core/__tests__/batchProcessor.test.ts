import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import JSZip from 'jszip';
import { buildBatchZip, processBatch } from '../engine/batchProcessor';
import { SpreadsheetSheet, StructuredDocument } from '../types';
import { selectPrimaryPersonColumn } from '../catalog/semanticDictionary';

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
  it('prioriza a coluna da pessoa principal e ignora representante, contratante e ID', () => {
    const columns = [
      { id: 'x::0', header: 'Representante_Legal', sourceHeader: 'Representante_Legal', index: 0, profile: 'name' as const, profileConfidence: 1, nonEmptyCount: 2 },
      { id: 'x::1', header: 'ID', sourceHeader: 'ID', index: 1, profile: 'number' as const, profileConfidence: 1, nonEmptyCount: 2 },
      { id: 'x::2', header: 'Nome_Completo', sourceHeader: 'Nome_Completo', index: 2, profile: 'name' as const, profileConfidence: 1, nonEmptyCount: 2 },
      { id: 'x::3', header: 'Nome_Rep', sourceHeader: 'Nome_Rep', index: 3, profile: 'name' as const, profileConfidence: 1, nonEmptyCount: 2 },
    ];
    expect(selectPrimaryPersonColumn(columns)).toBe('Nome_Completo');
  });

  it('gera um documento por linha e torna nomes seguros e únicos', async () => {
    const source = sourceSheet(['A/B', 'A/B']); const input = template(false);
    const result = await processBatch({ originalBuffer: input.buffer, document: input.document, mappings: [], sheets: [source], selectedSheet: 'People', rowIndices: [0, 1], identifierColumn: 'Nome' });
    expect(result.items.map((item) => item.fileName)).toEqual(['A_B_Contrato.docx', 'A_B_Contrato_2.docx']);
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
  it('ignores intentionally protected empty fields when assigning batch review status', async () => {
    const source = sourceSheet(['Pessoa A']); const input = template(true);
    const protectedAnchor = { ...input.document.anchors[0]!, protectedFixed: true, protectionReason: 'contracting_party' as const };
    const result = await processBatch({ originalBuffer: input.buffer, document: { ...input.document, anchors: [protectedAnchor] }, mappings: [{ anchor: protectedAnchor, semanticKey: 'cpf', status: 'not_found', score: 0, selected: null, candidates: [], rejectedCandidates: [], decisionReason: 'Preserved.' }], sheets: [source], selectedSheet: 'People', rowIndices: [0], identifierColumn: 'Nome' });
    expect(result.items[0]?.auditReport.emptyDocumentFields[0]?.protectedFixed).toBe(true);
    expect(result.items[0]?.status).toBe('ready');
  });
  it('não inclui no ZIP documento cujo relatório marca falha de integridade', async () => {
    const source = sourceSheet(['Pessoa A']); const input = template(false);
    const result = await processBatch({ originalBuffer: input.buffer, document: input.document, mappings: [], sheets: [source], selectedSheet: 'People', rowIndices: [0], identifierColumn: 'Nome' });
    result.items[0]!.auditReport.valid = false;
    const zip = await buildBatchZip(result, false);
    const archive = await JSZip.loadAsync(await zip.arrayBuffer());
    expect(Object.keys(archive.files).filter((name) => name.endsWith('.docx'))).toHaveLength(0);
  });
});

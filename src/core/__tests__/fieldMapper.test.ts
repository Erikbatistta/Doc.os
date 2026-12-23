import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import { interpretAnchors } from '../mapper/fieldMapper';
import { fillInterpretedDocument, transformDatePart } from '../engine/docxFiller';
import { DocumentAnchor, SpreadsheetSheet, StructuredDocument } from '../types';

function anchor(label: string, section: DocumentAnchor['section'] = 'general', protectedFixed = false): DocumentAnchor {
  const sourceText = `{{${label}}}`;
  return { id: `a-${label}-${section}`, label, sourceText, kind: 'legacy_curly', section, xmlPart: 'word/document.xml', paragraphIndex: 0, start: 0, end: sourceText.length, insertion: false, protectedFixed };
}
function sheet(columns: Array<{ header: string; profile: SpreadsheetSheet['columns'][number]['profile']; value?: string }>): SpreadsheetSheet {
  const mapped = columns.map((column, index) => ({ id: `S::${index}`, header: column.header, sourceHeader: column.header, index, profile: column.profile, profileConfidence: 1, nonEmptyCount: column.value ? 1 : 0 }));
  return { name: 'S', headerRowIndex: 0, headers: mapped.map((item) => item.header), columns: mapped, rows: [Object.fromEntries(columns.map((item) => [item.header, item.value ?? '']))], sampleRows: [], totalRows: 1 };
}

describe('fieldMapper determinístico', () => {
  it('reconhece equivalência sem precisar de marcador artificial', () => {
    const result = interpretAnchors([anchor('CPF')], [sheet([{ header: 'CPF', profile: 'cpf', value: '529.982.247-25' }])]);
    expect(result[0]?.status).toBe('auto_approved');
    expect(result[0]?.selected?.column).toBe('CPF');
  });

  it('isola candidatos de contratante e contratado pelo escopo', () => {
    const source = sheet([{ header: 'CPF Contratante', profile: 'cpf' }, { header: 'CPF Contratado', profile: 'cpf' }]);
    const result = interpretAnchors([anchor('CPF', 'service_provider'), anchor('CPF', 'contracting_party')], [source]);
    expect(result[0]?.selected?.column).toBe('CPF Contratado');
    expect(result[1]?.selected?.column).toBe('CPF Contratante');
  });

  it('propõe composição ordenada de componentes de endereço', () => {
    const source = sheet([
      { header: 'Logradouro', profile: 'address' }, { header: 'Numero', profile: 'number' },
      { header: 'Complemento', profile: 'text' }, { header: 'Bairro', profile: 'text' },
      { header: 'Cidade_UF', profile: 'text' }, { header: 'CEP', profile: 'cep' },
    ]);
    const result = interpretAnchors([anchor('Logradouro, nº, Complemento, Bairro, Cidade/UF, CEP')], [source]);
    expect(result[0]?.sourceColumns?.map((item) => item.column)).toEqual(['Logradouro', 'Numero', 'Complemento', 'Bairro', 'Cidade_UF', 'CEP']);
    expect(result[0]?.status).toBe('needs_confirmation');
  });

  it('extrai dia e mês por extenso e bloqueia âncora protegida', () => {
    const dateSheet = sheet([{ header: 'Data do contrato', profile: 'date', value: '20/12/2026' }]);
    const mappings = interpretAnchors([anchor('dia'), anchor('mês'), anchor('CPF', 'contracting_party', true)], [dateSheet]);
    expect(mappings[0]?.transform).toBe('day');
    expect(mappings[1]?.transform).toBe('month_name');
    expect(transformDatePart('20/12/2026', 'day')).toBe('20');
    expect(transformDatePart('20/12/2026', 'month_name')).toBe('dezembro');
    expect(mappings[2]?.status).toBe('not_found');
    expect(mappings[2]?.selected).toBeNull();
  });

  it('compõe valores em ordem e ignora células vazias no preenchimento real', async () => {
    const label = 'Endereco completo'; const marker = `{{${label}}}`;
    const zip = new PizZip();
    zip.file('word/document.xml', `<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>${marker}</w:t></w:r></w:p></w:body></w:document>`);
    const document: StructuredDocument = { fileName: 'fixture.docx', fileFormat: 'docx', text: marker, fields: [], anchors: [anchor(label)], blocks: [] };
    document.anchors[0]!.end = marker.length;
    const source = sheet([{ header: 'Rua', profile: 'address', value: 'Av. Central' }, { header: 'Complemento', profile: 'text', value: ' ' }, { header: 'Cidade', profile: 'text', value: 'Recife' }]);
    const candidates = source.columns.map((column) => ({ sheetName: 'S', columnId: column.id, column: column.sourceHeader, columnKey: column.header, score: 70, evidences: [], rejectedReasons: [] }));
    const mapping = { anchor: document.anchors[0]!, semanticKey: 'address', status: 'manual_confirmed' as const, score: 75, selected: null, sourceColumns: candidates.map((candidate, index) => ({ ...candidate, prefix: '', separator: index ? ', ' : '' })), candidates, rejectedCandidates: [], decisionReason: 'Confirmado' };
    const filled = fillInterpretedDocument(zip.generate({ type: 'arraybuffer' }), document, [mapping], [source], { S: 0 });
    const output = new PizZip(await filled.blob.arrayBuffer()).file('word/document.xml')?.asText();
    expect(output).toContain('Av. Central, Recife');
    expect(output).not.toContain('Av. Central, , Recife');
  });
});

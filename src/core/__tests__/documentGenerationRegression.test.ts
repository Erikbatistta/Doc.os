import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import { readDocx } from '../readers/docxReader';
import { interpretAnchors } from '../mapper/fieldMapper';
import { fillInterpretedDocument } from '../engine/docxFiller';
import { processBatch } from '../engine/batchProcessor';
import { SpreadsheetSheet, ValueProfile } from '../types';

const xml = '<w:document xmlns:w="urn:w"><w:body><w:p>'
  + '<w:r><w:t>CONTRATANTE: Empresa Alfa, representada por [Nome do Representante], RG nº [n</w:t></w:r>'
  + '<w:r><w:t>úmero], CPF/MF sob o nº [número].</w:t></w:r><w:r><w:br/></w:r>'
  + '<w:r><w:t>CONTRATADO(A): [Nome Completo], RG nº [n</w:t></w:r><w:r><w:t>úmero], inscrito(a) no CPF/MF sob o nº [número], residente no endereço [Endereço completo], dados bancários / chave PIX: [inserir dados para pagamento].</w:t></w:r>'
  + '</w:p></w:body></w:document>';

function inputTemplate(): { buffer: ArrayBuffer; file: File } {
  const zip = new PizZip();
  zip.file('word/document.xml', xml);
  const buffer = zip.generate({ type: 'arraybuffer' });
  return { buffer, file: new File([buffer], 'contrato-sintetico.docx') };
}

function peopleSheet(): SpreadsheetSheet {
  const columns: Array<{ header: string; profile: ValueProfile; values: string[] }> = [
    { header: 'Nome_Completo', profile: 'name', values: ['Pessoa Sintética Um', 'Pessoa Sintética Dois'] },
    { header: 'RG', profile: 'rg', values: ['RG-TESTE-001', 'RG-TESTE-002'] },
    { header: 'CPF', profile: 'cpf', values: ['111.111.111-11', '222.222.222-22'] },
    { header: 'Logradouro', profile: 'address', values: ['Rua Sintética A', 'Rua Sintética B'] },
    { header: 'Numero', profile: 'number', values: ['240', '850'] },
    { header: 'Complemento', profile: 'text', values: ['Casa 1', 'Apto 2'] },
    { header: 'Bairro', profile: 'text', values: ['Centro', 'Norte'] },
    { header: 'Cidade_UF', profile: 'text', values: ['Araxá/MG', 'Recife/PE'] },
    { header: 'CEP', profile: 'cep', values: ['38183-000', '50000-000'] },
    { header: 'Chave_PIX', profile: 'pix', values: ['chave-sintetica-um', 'chave-sintetica-dois'] },
    { header: 'RG_Rep', profile: 'rg', values: ['RG-REP-001', 'RG-REP-002'] },
    { header: 'CPF_Rep', profile: 'cpf', values: ['333.333.333-33', '444.444.444-44'] },
  ];
  const rows = [0, 1].map((index) => Object.fromEntries(columns.map((column) => [column.header, column.values[index]!]))) as Array<Record<string, unknown>>;
  return {
    name: 'Dados', headerRowIndex: 0, headers: columns.map((column) => column.header),
    columns: columns.map((column, index) => ({ id: `Dados::${index}`, header: column.header, sourceHeader: column.header, index, profile: column.profile, profileConfidence: 1, nonEmptyCount: 2 })),
    rows, sampleRows: rows, totalRows: rows.length,
  };
}

async function generatedXml(buffer: ArrayBuffer): Promise<string> {
  return new PizZip(buffer).file('word/document.xml')?.asText() ?? '';
}

describe('regressão de geração documental para RG, CPF e âncoras repetidas', () => {
  it('mapeia e preenche RG/CPF do contratado, preserva o representante e compõe endereço/PIX após quebra e runs', async () => {
    const template = inputTemplate();
    const document = await readDocx(template.file);
    const source = peopleSheet();
    const mappings = interpretAnchors(document.anchors, [source]);
    const contractorIds = mappings.filter((mapping) => mapping.anchor.section === 'service_provider' && mapping.anchor.label === 'número');
    const representativeIds = mappings.filter((mapping) => mapping.anchor.section === 'representative' && mapping.anchor.label === 'número');

    expect(contractorIds.map((mapping) => mapping.semanticKey)).toEqual(['rg', 'cpf']);
    expect(contractorIds.map((mapping) => mapping.selected?.column)).toEqual(['RG', 'CPF']);
    expect(new Set(contractorIds.map((mapping) => mapping.anchor.groupId)).size).toBe(2);
    expect(representativeIds).toHaveLength(2);
    expect(representativeIds.every((mapping) => mapping.anchor.protectedFixed && mapping.status === 'not_found')).toBe(true);

    const filled = fillInterpretedDocument(template.buffer, document, mappings, [source], { Dados: 0 });
    const output = await generatedXml(await filled.blob.arrayBuffer());
    const outputText = output.replace(/<[^>]+>/g, '');
    expect(output).toContain('RG nº RG-TESTE-001');
    expect(output).toContain('CPF/MF sob o nº 111.111.111-11');
    expect(outputText).toContain('RG nº [número]');
    expect(outputText).toContain('CPF/MF sob o nº [número]');
    expect(output).toContain('Rua Sintética A, 240, Casa 1, Centro, Araxá/MG, 38183-000');
    expect(output).toContain('dados bancários / chave PIX: chave-sintetica-um');
    expect(output).not.toContain('RG-REP-001');
    expect(output).not.toContain('333.333.333-33');
  });

  it('uses immediate RG and CPF context and replaces both repeated generic markers in generated DOCX', async () => {
    const exactXml = '<w:document xmlns:w="urn:w"><w:body><w:p>'
      + '<w:r><w:t>CONTRATANTE: Empresa Alfa, RG n\u00ba [n\u00famero], CPF/MF sob o n\u00ba [n\u00famero].</w:t></w:r>'
      + '<w:r><w:br/></w:r>'
      + '<w:r><w:t>CONTRATADO(A): Portador(a) da C\u00e9dula de Identidade RG n\u00ba [n</w:t></w:r>'
      + '<w:r><w:t>\u00famero], inscrito(a) no CPF/MF sob o n\u00ba [n\u00famero].</w:t></w:r>'
      + '</w:p></w:body></w:document>';
    const zip = new PizZip();
    zip.file('word/document.xml', exactXml);
    const original = zip.generate({ type: 'arraybuffer' });
    const document = await readDocx(new File([original], 'identidade-sintetica.docx'));
    const source = peopleSheet();
    source.rows[0] = { ...source.rows[0], RG: '45.678.912-3', CPF: '123.456.789-00' };
    for (const header of ['RG', 'CPF']) {
      const column = source.columns.find((item) => item.header === header);
      if (column) { column.profile = 'mixed'; column.profileConfidence = 0.2; }
    }
    const mappings = interpretAnchors(document.anchors, [source]);
    const identities = mappings.filter((item) => item.anchor.section === 'service_provider' && item.anchor.label === 'n\u00famero');

    expect(identities.map((item) => item.semanticKey)).toEqual(['rg', 'cpf']);
    expect(identities.map((item) => item.selected?.column)).toEqual(['RG', 'CPF']);
    expect(identities.every((item) => item.status === 'auto_approved')).toBe(true);
    const filled = fillInterpretedDocument(original, document, mappings, [source], { Dados: 0 });
    const output = await generatedXml(await filled.blob.arrayBuffer());
    const outputText = output.replace(/<[^>]+>/g, '');

    expect(outputText).toContain('Portador(a) da C\u00e9dula de Identidade RG n\u00ba 45.678.912-3, inscrito(a) no CPF/MF sob o n\u00ba 123.456.789-00.');
    expect(outputText).toContain('CONTRATANTE: Empresa Alfa, RG n\u00ba [n\u00famero], CPF/MF sob o n\u00ba [n\u00famero].');
  });

  it('usa os mesmos mapeamentos para gerar DOCX diferentes por linha em lote', async () => {
    const template = inputTemplate();
    const document = await readDocx(template.file);
    const source = peopleSheet();
    const mappings = interpretAnchors(document.anchors, [source]);
    const batch = await processBatch({ originalBuffer: template.buffer, document, mappings, sheets: [source], selectedSheet: 'Dados', rowIndices: [0, 1], identifierColumn: 'Nome_Completo' });

    expect(batch.items).toHaveLength(2);
    const first = await generatedXml(batch.items[0]!.docxBuffer!);
    const second = await generatedXml(batch.items[1]!.docxBuffer!);
    expect(first).toContain('RG nº RG-TESTE-001');
    expect(first).toContain('CPF/MF sob o nº 111.111.111-11');
    expect(second).toContain('RG nº RG-TESTE-002');
    expect(second).toContain('CPF/MF sob o nº 222.222.222-22');
    expect(first).toContain('Rua Sintética A, 240');
    expect(second).toContain('Rua Sintética B, 850');
    expect(first).not.toContain('RG-TESTE-002');
    expect(second).not.toContain('CPF/MF sob o nº 111.111.111-11');
    expect(batch.items.every((item) => item.docxBuffer && item.auditReport.valid)).toBe(true);
  });
});

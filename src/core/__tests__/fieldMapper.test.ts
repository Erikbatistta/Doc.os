import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import { interpretAnchors } from '../mapper/fieldMapper';
import { fillInterpretedDocument, transformDatePart } from '../engine/docxFiller';
import { DocumentAnchor, SpreadsheetSheet, StructuredDocument } from '../types';
import { serviceContractProfile } from '../profiles/serviceContractProfile';
import { readDocx } from '../readers/docxReader';

function anchor(label: string, section: DocumentAnchor['section'] = 'general', protectedFixed = false): DocumentAnchor {
  const sourceText = `{{${label}}}`;
  return { id: `a-${label}-${section}`, label, sourceText, kind: 'legacy_curly', section, xmlPart: 'word/document.xml', paragraphIndex: 0, start: 0, end: sourceText.length, insertion: false, protectedFixed };
}
function sheet(columns: Array<{ header: string; profile: SpreadsheetSheet['columns'][number]['profile']; value?: string }>): SpreadsheetSheet {
  const mapped = columns.map((column, index) => ({ id: `S::${index}`, header: column.header, sourceHeader: column.header, index, profile: column.profile, profileConfidence: 1, nonEmptyCount: column.value ? 1 : 0 }));
  return { name: 'S', headerRowIndex: 0, headers: mapped.map((item) => item.header), columns: mapped, rows: [Object.fromEntries(columns.map((item) => [item.header, item.value ?? '']))], sampleRows: [], totalRows: 1 };
}

describe('fieldMapper determinístico', () => {
  it('keeps contracted preamble fields separate from clause payment and groups generic labels by concept', async () => {
    const zip = new PizZip();
    const paragraphs = [
      'CONTRATADO(A): [NOME COMPLETO DO(A) PRESTADOR(A)] | RG no [numero] | CPF/MF sob o no [numero] | telefone: [numero] | Dados bancarios / chave PIX: [inserir dados para pagamento]',
      'CLAUSULA PRIMEIRA: Objeto do contrato.',
      'CLAUSULA QUINTA: O pagamento ocorrera em ate [numero] dias uteis.',
      'Ate o dia [data limite].',
      'As partes assinam: [NOME COMPLETO DO(A) PRESTADOR(A)]',
    ];
    zip.file('word/document.xml', '<w:document xmlns:w="urn:w"><w:body>' + paragraphs.map((text) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>').join('') + '</w:body></w:document>');
    const document = await readDocx(new File([zip.generate({ type: 'uint8array' })], 'scope-groups.docx'));
    const numbers = document.anchors.filter((item) => item.label.toLowerCase() === 'numero');
    expect(numbers.map((item) => item.section)).toEqual(['service_provider', 'service_provider', 'service_provider', 'payment_terms']);
    expect(new Set(numbers.map((item) => item.groupId)).size).toBe(4);
    const personalName = document.anchors.filter((item) => item.label.includes('NOME COMPLETO'));
    expect(personalName).toHaveLength(2);
    expect(personalName[0]?.groupId).toBe(personalName[1]?.groupId);
    const paymentData = document.anchors.find((item) => item.label.includes('inserir dados'));
    expect(paymentData?.section).toBe('service_provider');
  });

  it('captures nearby label and ignores long signature rules', async () => {
    const zip = new PizZip();
    zip.file('word/document.xml', '<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>CPF/MF sob o no [numero]</w:t></w:r></w:p><w:p><w:r><w:t>____________________ Contratado</w:t></w:r></w:p><w:p><w:r><w:t>TESTEMUNHAS:</w:t></w:r></w:p></w:body></w:document>');
    const document = await readDocx(new File([zip.generate({ type: 'uint8array' })], 'scope.docx'));
    expect(document.anchors[0]?.precedingLabel).toContain('CPF/MF sob o no');
    expect(document.anchors.some((item) => item.sourceText.length >= 10 && /^_+$/.test(item.sourceText))).toBe(false);
    expect(document.blocks.find((item) => item.text === 'TESTEMUNHAS:')?.section).toBe('witnesses');
  });

  it('reconhece equivalência sem precisar de marcador artificial', () => {
    const result = interpretAnchors([anchor('CPF')], [sheet([{ header: 'CPF', profile: 'cpf', value: '529.982.247-25' }])]);
    expect(result[0]?.status).toBe('auto_approved');
    expect(result[0]?.selected?.column).toBe('CPF');
  });

  it('auto-approves exact semantic values in the matching party scope', () => {
    const result = interpretAnchors([anchor('CPF', 'service_provider')], [sheet([{ header: 'CPF', profile: 'cpf', value: '529.982.247-25' }])]);
    expect(result[0]?.status).toBe('auto_approved');
    expect(result[0]?.score).toBeGreaterThanOrEqual(88);
  });

  it('keeps the best uncertain candidate selected until explicit confirmation', () => {
    const result = interpretAnchors([anchor('Contratado')], [sheet([{ header: 'Nome', profile: 'text', value: 'Ana Silva' }])]);
    expect(result[0]?.status).toBe('needs_confirmation');
    expect(result[0]?.selected?.column).toBe('Nome');
    expect(result[0]?.score).toBeGreaterThanOrEqual(50);
    expect(result[0]?.score).toBeLessThan(80);
  });

  it('auto-approves direct personal concepts in provider scope', () => {
    const source = sheet([{ header: 'Nacionalidade', profile: 'text', value: 'Brasileira' }, { header: 'Estado Civil', profile: 'text', value: 'Solteira' }, { header: 'Profissao', profile: 'text', value: 'Atendente' }]);
    const result = interpretAnchors([anchor('Nacionalidade', 'service_provider'), anchor('Estado Civil', 'service_provider'), anchor('Profissao', 'service_provider')], [source]);
    expect(result.every((item) => item.status === 'auto_approved' && item.score >= 82)).toBe(true);
  });

  it('excludes other-party and civil-status columns from complete address composition', () => {
    const source = sheet([
      { header: 'Endereco_Sede', profile: 'address', value: 'Rua da Empresa' }, { header: 'Logradouro_Contratado', profile: 'address', value: 'Av. Central' },
      { header: 'Numero_Contratado', profile: 'number', value: '10' }, { header: 'Complemento_Contratado', profile: 'text', value: 'Sala 2' },
      { header: 'Bairro_Contratado', profile: 'text', value: 'Centro' }, { header: 'Cidade_UF_Contratado', profile: 'text', value: 'Recife/PE' },
      { header: 'Estado_Civil_Rep', profile: 'text', value: 'Casado' }, { header: 'CEP_Contratado', profile: 'cep', value: '50000-000' },
      { header: 'Representante_Legal', profile: 'name', value: 'Ana Silva' },
    ]);
    const result = interpretAnchors([anchor('Endereco completo', 'service_provider')], [source])[0];
    expect(result?.status).toBe('auto_approved');
    expect(result?.sourceColumns?.map((part) => part.column)).toEqual(['Logradouro_Contratado', 'Numero_Contratado', 'Complemento_Contratado', 'Bairro_Contratado', 'Cidade_UF_Contratado', 'CEP_Contratado']);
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
    expect(result[0]?.score).toBeLessThan(80);
  });

  it('usa o rótulo contextual para desambiguar âncora genérica e aprova a coluna do representante', () => {
    const contextual = { ...anchor('número', 'representative'), precedingLabel: 'CPF/MF sob o nº' };
    const source = sheet([{ header: 'CPF_Rep', profile: 'cpf', value: '529.982.247-25' }, { header: 'CPF_Contratado', profile: 'cpf', value: '111.444.777-35' }]);
    const result = interpretAnchors([contextual], [source]);
    expect(result[0]?.selected?.column).toBe('CPF_Rep');
    expect(result[0]?.score).toBeGreaterThanOrEqual(88);
  });

  it('segmenta pagamento, fecho e testemunhas sem classificar o fecho como protegido', () => {
    expect(serviceContractProfile.classifyText('O pagamento ocorrerá em até 5 dias úteis por transferência.', 'clauses')).toBe('payment_terms');
    expect(serviceContractProfile.classifyText('São Paulo, [dia] de [mês] de 2026')).toBe('closing_date');
    expect(serviceContractProfile.classifyText('TESTEMUNHAS:')).toBe('witnesses');
    expect(serviceContractProfile.classifyText('Nome da testemunha [nome]')).not.toBe('witnesses');
  });

  it('aprova extração parcial de data de assinatura em fecho com confiança mínima 85', () => {
    const closingDate = { ...anchor('dia', 'closing_date'), precedingLabel: 'São Paulo, ' };
    const result = interpretAnchors([closingDate], [sheet([{ header: 'Data_Assinatura', profile: 'date', value: '20/12/2026' }])]);
    expect(result[0]?.status).toBe('auto_approved');
    expect(result[0]?.score).toBeGreaterThanOrEqual(85);
    expect(result[0]?.transform).toBe('day');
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

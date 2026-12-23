import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import { interpretAnchors } from '../mapper/fieldMapper';
import { fillInterpretedDocument, transformDatePart } from '../engine/docxFiller';
import { DocumentAnchor, SpreadsheetSheet, StructuredDocument } from '../types';
import { serviceContractProfile } from '../profiles/serviceContractProfile';
import { readDocx } from '../readers/docxReader';
import { createInterpretationAudit } from '../audit/auditEngine';

function anchor(label: string, section: DocumentAnchor['section'] = 'general', protectedFixed = false): DocumentAnchor {
  const sourceText = `{{${label}}}`;
  return { id: `a-${label}-${section}`, label, sourceText, kind: 'legacy_curly', section, xmlPart: 'word/document.xml', paragraphIndex: 0, start: 0, end: sourceText.length, insertion: false, protectedFixed };
}
function sheet(columns: Array<{ header: string; profile: SpreadsheetSheet['columns'][number]['profile']; value?: string }>): SpreadsheetSheet {
  const mapped = columns.map((column, index) => ({ id: `S::${index}`, header: column.header, sourceHeader: column.header, index, profile: column.profile, profileConfidence: 1, nonEmptyCount: column.value ? 1 : 0 }));
  return { name: 'S', headerRowIndex: 0, headers: mapped.map((item) => item.header), columns: mapped, rows: [Object.fromEntries(columns.map((item) => [item.header, item.value ?? '']))], sampleRows: [], totalRows: 1 };
}
function sheetWithRows(columns: Array<{ header: string; profile: SpreadsheetSheet['columns'][number]['profile']; values: string[] }>): SpreadsheetSheet {
  const mapped = columns.map((column, index) => ({ id: `S::${index}`, header: column.header, sourceHeader: column.header, index, profile: column.profile, profileConfidence: 1, nonEmptyCount: column.values.filter((value) => value.trim()).length }));
  const totalRows = Math.max(0, ...columns.map((column) => column.values.length));
  const rows = Array.from({ length: totalRows }, (_, rowIndex) => Object.fromEntries(columns.map((column) => [column.header, column.values[rowIndex] ?? ''])));
  return { name: 'S', headerRowIndex: 0, headers: mapped.map((item) => item.header), columns: mapped, rows, sampleRows: rows.slice(0, 5), totalRows };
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

  it('isola o rótulo imediato e vincula RG, CPF e e-mail a conceitos e valores distintos', async () => {
    const zip = new PizZip();
    const text = 'Profissão [profissão], portador(a) da Cédula de Identidade RG nº [número]; inscrito(a) no CPF/MF sob o nº [número]; e-mail: [número]';
    zip.file('word/document.xml', `<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
    const document = await readDocx(new File([zip.generate({ type: 'uint8array' })], 'labels.docx'));
    const generic = document.anchors.filter((item) => item.label === 'número');
    expect(generic).toHaveLength(3);
    expect(generic.map((item) => item.semanticKey)).toEqual(['rg', 'cpf', 'email']);
    expect(generic[0]?.precedingLabel).not.toContain('[profissão]');
    expect(new Set(generic.map((item) => item.groupId)).size).toBe(3);
    const source = sheet([
      { header: 'RG', profile: 'rg', value: 'MG-12.345.678' },
      { header: 'CPF', profile: 'cpf', value: '529.982.247-25' },
      { header: 'E-mail', profile: 'email', value: 'pessoa@exemplo.com' },
    ]);
    const mappings = interpretAnchors(generic, [source]);
    expect(mappings.map((item) => item.selected?.column)).toEqual(['RG', 'CPF', 'E-mail']);
    expect(mappings.map((item) => source.rows[0]?.[item.selected?.columnKey ?? ''])).toEqual(['MG-12.345.678', '529.982.247-25', 'pessoa@exemplo.com']);
  });

  it('bloqueia dados genéricos entre representante e contratado e exige mesmo conceito', () => {
    const representativeCpf = { ...anchor('CPF', 'representative'), precedingLabel: 'CPF do representante' };
    const representativeNationality = { ...anchor('nacionalidade', 'representative'), precedingLabel: 'Representante legal, nacionalidade' };
    const source = sheet([
      { header: 'CPF', profile: 'cpf', value: '529.982.247-25' },
      { header: 'CPF_Rep', profile: 'cpf', value: '111.444.777-35' },
      { header: 'Nacionalidade', profile: 'text', value: 'Brasileira' },
      { header: 'Representante_Legal', profile: 'name', value: 'Nome Responsável' },
    ]);
    const mappings = interpretAnchors([representativeCpf, representativeNationality], [source]);
    expect(mappings[0]?.selected?.column).toBe('CPF_Rep');
    expect(mappings[1]?.selected).toBeNull();
  });

  it('interpreta preâmbulo completo fragmentado entre runs sem cruzar partes ou endereços', async () => {
    const chunks = [
      'CONTRATANTE: Empresa Alfa, com sede na [Endereço da Sede], neste ato representada por seu representante legal [Nome do Representante], RG nº [número], inscrito(a) no CPF/MF sob o nº [número]. ',
      'CONTRATADO(A): [Nome Completo], RG nº [número], inscrito(a) no CPF/MF sob o nº [número], residente no endereço [Endereço completo].',
    ];
    const zip = new PizZip();
    zip.file('word/document.xml', `<w:document xmlns:w="urn:w"><w:body><w:p>${chunks.flatMap((chunk) => chunk.match(/.{1,27}/gu) ?? []).map((part) => `<w:r><w:t>${part}</w:t></w:r>`).join('')}</w:p></w:body></w:document>`);
    const document = await readDocx(new File([zip.generate({ type: 'uint8array' })], 'full-parties.docx'));
    const source = sheet([
      { header: 'Representante_Legal', profile: 'name', value: 'Ana Representante' },
      { header: 'RG_Rep', profile: 'rg', value: 'MG-REP-123' },
      { header: 'CPF_Rep', profile: 'cpf', value: '529.982.247-25' },
      { header: 'RG', profile: 'rg', value: 'SP-CONTR-456' },
      { header: 'CPF', profile: 'cpf', value: '111.444.777-35' },
      { header: 'Endereco_Sede', profile: 'address', value: 'Av. Empresarial, 900, Araxá/MG' },
      { header: 'Logradouro', profile: 'address', value: 'Rua Residencial' },
      { header: 'Numero', profile: 'number', value: '240' },
      { header: 'Complemento', profile: 'text', value: 'Apto 12' },
      { header: 'Bairro', profile: 'text', value: 'Centro' },
      { header: 'Cidade_UF', profile: 'text', value: 'Araxá/MG' },
      { header: 'CEP', profile: 'cep', value: '38183-000' },
    ]);
    const mappings = interpretAnchors(document.anchors, [source]);
    const find = (label: string, section: DocumentAnchor['section']) => mappings.find((item) => item.anchor.label.toLowerCase() === label.toLowerCase() && item.anchor.section === section);
    const representativeName = find('Nome do Representante', 'representative');
    expect(representativeName?.anchor.protectedFixed).toBe(true);
    expect(representativeName?.candidates[0]?.column).toBe('Representante_Legal');
    const companyAddress = find('Endereço da Sede', 'contracting_party');
    expect(companyAddress?.anchor.protectedFixed).toBe(true);
    expect(companyAddress?.candidates[0]?.column).toBe('Endereco_Sede');
    expect(companyAddress?.candidates[0]?.score).toBeGreaterThanOrEqual(80);
    const repIds = mappings.filter((item) => item.anchor.label === 'número' && item.anchor.section === 'representative');
    const contractorIds = mappings.filter((item) => item.anchor.label === 'número' && item.anchor.section === 'service_provider');
    expect(repIds.map((item) => item.anchor.semanticKey)).toEqual(['rg', 'cpf']);
    expect(repIds.every((item) => item.anchor.protectedFixed)).toBe(true);
    expect(repIds.map((item) => item.candidates[0]?.column)).toEqual(['RG_Rep', 'CPF_Rep']);
    expect(contractorIds.map((item) => item.semanticKey)).toEqual(['rg', 'cpf']);
    expect(contractorIds.map((item) => item.selected?.column)).toEqual(['RG', 'CPF']);
    expect(contractorIds.every((item) => item.selected?.column !== 'Numero')).toBe(true);
    const residential = find('Endereço completo', 'service_provider');
    expect(residential?.selected).toBeNull();
    expect(residential?.sourceColumns?.map((part) => part.column)).toEqual(['Logradouro', 'Numero', 'Complemento', 'Bairro', 'Cidade_UF', 'CEP']);
    expect(residential?.sourceColumns?.some((part) => part.column === 'Endereco_Sede')).toBe(false);
  });

  it('separa blocos no w:br, protege Contratante e Representante e preenche Contratado com endereço e dados bancários', async () => {
    const xml = '<w:document xmlns:w="urn:w"><w:body><w:p>'
      + '<w:r><w:t>CONTRATANTE: Empresa Alfa, com sede na [Endereço da Sede], representada por [Nome do Representante], RG nº [número], CPF/MF sob o nº [número].</w:t></w:r>'
      + '<w:r><w:br/></w:r>'
      + '<w:r><w:t>CONTRATADO(A): [Nome Completo], RG nº [número], inscrito(a) no CPF/MF sob o nº [número], residente no endereço [Endereço completo], dados bancários / chave PIX: [inserir dados para pagamento].</w:t></w:r>'
      + '</w:p></w:body></w:document>';
    const zip = new PizZip(); zip.file('word/document.xml', xml);
    const original = zip.generate({ type: 'arraybuffer' });
    const document = await readDocx(new File([original], 'soft-break.docx'));
    expect(document.anchors.map((item) => item.section)).toEqual([
      'contracting_party', 'representative', 'representative', 'representative',
      'service_provider', 'service_provider', 'service_provider', 'service_provider', 'service_provider',
    ]);
    expect(document.anchors.slice(0, 4).every((item) => item.protectedFixed)).toBe(true);
    const source = sheet([
      { header: 'Endereco_Sede', profile: 'address', value: 'Rua Empresarial, 900' },
      { header: 'Nome_Representante', profile: 'name', value: 'Ana Representante' },
      { header: 'RG_Rep', profile: 'rg', value: 'MG-REP-123' },
      { header: 'CPF_Rep', profile: 'cpf', value: '529.982.247-25' },
      { header: 'Nome_Completo', profile: 'name', value: 'Lucas Prestador' },
      { header: 'RG', profile: 'rg', value: 'SP-456789' },
      { header: 'CPF', profile: 'cpf', value: '111.444.777-35' },
      { header: 'Logradouro', profile: 'address', value: 'Rua das Acácias' },
      { header: 'Numero', profile: 'number', value: '240' },
      { header: 'Complemento', profile: 'text', value: 'Apto 12' },
      { header: 'Bairro', profile: 'text', value: 'Centro' },
      { header: 'Cidade_UF', profile: 'text', value: 'Araxá/MG' },
      { header: 'CEP', profile: 'cep', value: '38183-000' },
      { header: 'Banco', profile: 'text', value: 'Nubank (260)' },
      { header: 'Agencia', profile: 'bank_branch', value: '0001' },
      { header: 'Conta', profile: 'bank_account', value: '9876543-2' },
      { header: 'Tipo_Conta', profile: 'text', value: 'Corrente' },
      { header: 'Chave_PIX', profile: 'pix', value: '123.456.789-00' },
    ]);
    const mappings = interpretAnchors(document.anchors, [source]);
    const representativeName = mappings.find((item) => item.anchor.label === 'Nome do Representante');
    expect(representativeName?.anchor.protectedFixed).toBe(true);
    expect(representativeName?.candidates[0]?.column).toBe('Nome_Representante');
    const contractorNumbers = mappings.filter((item) => item.anchor.label === 'número' && item.anchor.section === 'service_provider');
    expect(contractorNumbers.map((item) => item.semanticKey)).toEqual(['rg', 'cpf']);
    expect(contractorNumbers.map((item) => item.selected?.column)).toEqual(['RG', 'CPF']);
    expect(contractorNumbers.every((item) => item.score >= 92)).toBe(true);
    expect(contractorNumbers.map((item) => item.candidates.find((candidate) => candidate.column === 'Numero')?.score)).toEqual([0, 0]);
    expect(contractorNumbers.every((item) => item.selected?.column !== 'Numero')).toBe(true);
    const address = mappings.find((item) => item.anchor.label === 'Endereço completo');
    const bank = mappings.find((item) => item.anchor.label === 'inserir dados para pagamento');
    expect(bank?.anchor.semanticKey).toBe('pix');
    expect(address?.sourceColumns?.map((part) => part.column)).toEqual(['Logradouro', 'Numero', 'Complemento', 'Bairro', 'Cidade_UF', 'CEP']);
    expect(bank?.status).toBe('auto_approved');
    expect(bank?.score).toBeGreaterThanOrEqual(88);
    expect(bank?.semanticKey).toBe('pix');
    expect(bank?.sourceColumns).toBeUndefined();
    expect(bank?.selected?.column).toBe('Chave_PIX');
    const filled = fillInterpretedDocument(original, document, mappings, [source], { S: 0 });
    const outputZip = new PizZip(await filled.blob.arrayBuffer());
    const outputXml = outputZip.file('word/document.xml')?.asText() ?? '';
    expect(outputXml).toContain('[Endereço da Sede]');
    expect(outputXml).toContain('[Nome do Representante]');
    expect(outputXml).toContain('[número]');
    expect(outputXml).toContain('SP-456789');
    expect(outputXml).toContain('111.444.777-35');
    expect(outputXml).toContain('Rua das Acácias, 240, Apto 12, Centro, Araxá/MG, 38183-000');
    expect(outputXml).toContain('dados bancários / chave PIX: 123.456.789-00');
  });

  it('preenche somente a coluna PIX de três contratados em âncora dividida entre runs', async () => {
    const xml = '<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>dados bancários / chave PIX: [inserir dados para </w:t></w:r>'
      + '<w:r><w:t>pagamento];</w:t></w:r></w:p></w:body></w:document>';
    const zip = new PizZip(); zip.file('word/document.xml', xml);
    const original = zip.generate({ type: 'arraybuffer' });
    const document = await readDocx(new File([original], 'banking-runs.docx'));
    expect(document.anchors).toHaveLength(1);
    expect(document.anchors[0]?.semanticKey).toBe('pix');
    const source = sheetWithRows([
      { header: 'Nome do Contratado', profile: 'name', values: ['Lucas Almeida Ferreira', 'Mariana Costa Nogueira', 'Rafael Mendes Oliveira', 'Pessoa Parcial', ''] },
      { header: 'Instituição Financeira', profile: 'text', values: ['Nubank (260)', 'Banco Inter (077)', 'Itaú (341)', 'Banco Parcial (001)', ''] },
      { header: 'Agência Bancária', profile: 'bank_branch', values: ['0001', '0001', '4521', '0007', ''] },
      { header: 'Conta Corrente', profile: 'bank_account', values: ['9876543-2', '1122334-5', '55667-8', '', ''] },
      { header: 'Tipo de Conta', profile: 'text', values: ['Corrente', 'Corrente', '', '', ''] },
      { header: 'Chave PIX do Prestador', profile: 'pix', values: ['123.456.789-00', 'mariana.nogueira@teste.com.br', '(11) 98765-1122', '', ''] },
    ]);
    const mappings = interpretAnchors(document.anchors, [source]);
    const mapping = mappings[0];
    expect(mapping?.status).toBe('auto_approved');
    expect(mapping?.score).toBeGreaterThanOrEqual(88);
    expect(mapping?.semanticKey).toBe('pix');
    expect(mapping?.sourceColumns).toBeUndefined();
    expect(mapping?.selected?.column).toBe('Chave PIX do Prestador');
    const expected = [
      'dados bancários / chave PIX: 123.456.789-00;',
      'dados bancários / chave PIX: mariana.nogueira@teste.com.br;',
      'dados bancários / chave PIX: (11) 98765-1122;',
    ];
    for (let rowIndex = 0; rowIndex < expected.length; rowIndex += 1) {
      const filled = fillInterpretedDocument(original, document, mappings, [source], { S: rowIndex });
      const outputXml = new PizZip(await filled.blob.arrayBuffer()).file('word/document.xml')?.asText() ?? '';
      expect(outputXml.replace(/<[^>]+>/g, '')).toContain(expected[rowIndex]);
      if (rowIndex < 3) expect(outputXml).not.toContain('[inserir dados para pagamento]');
      else expect(outputXml).toContain('[inserir dados para pagamento]');
    }
    const empty = fillInterpretedDocument(original, document, mappings, [source], { S: 4 });
    expect(empty.metadata.emptyTags).toContain('[inserir dados para pagamento]');
    const emptyAudit = createInterpretationAudit({ fillResult: empty, mappings, sheets: [source], selectedRows: { S: 4 }, document });
    expect(emptyAudit.emptyDocumentFields.some((field) => field.tag === '[inserir dados para pagamento]' && field.reason === 'empty_cell')).toBe(true);
  });

  it('aprova diretamente uma coluna única de dados bancários ou PIX', () => {
    const pixAnchor = { ...anchor('inserir dados para pagamento', 'service_provider'), precedingLabel: 'dados bancários / chave PIX:' };
    const pixMapping = interpretAnchors([pixAnchor], [sheet([{ header: 'Chave de pagamento PIX', profile: 'pix', value: 'mariana.nogueira@teste.com.br' }])])[0];
    expect(pixMapping?.semanticKey).toBe('pix');
    expect(pixMapping?.status).toBe('auto_approved');
    expect(pixMapping?.score).toBeGreaterThanOrEqual(88);
    expect(pixMapping?.selected?.column).toBe('Chave de pagamento PIX');
    const genericBankAnchor = { ...anchor('inserir dados para pagamento', 'service_provider'), precedingLabel: 'dados bancários:' };
    const bankMapping = interpretAnchors([genericBankAnchor], [sheet([{ header: 'Dados_Bancarios', profile: 'text', value: 'Itaú (341) | Ag: 4521 | Cc: 55667-8' }])])[0];
    expect(bankMapping?.semanticKey).toBe('dados_bancarios_pix');
    expect(bankMapping?.selected?.column).toBe('Dados_Bancarios');
  });

  it('não usa CPF, telefone ou e-mail como PIX quando não há coluna PIX e preserva a âncora no DOCX', async () => {
    const xml = '<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>dados bancários / chave PIX: [inserir dados para pagamento];</w:t></w:r></w:p></w:body></w:document>';
    const zip = new PizZip(); zip.file('word/document.xml', xml);
    const original = zip.generate({ type: 'arraybuffer' });
    const document = await readDocx(new File([original], 'pix-missing.docx'));
    const source = sheet([
      { header: 'CPF', profile: 'cpf', value: '123.456.789-00' },
      { header: 'Telefone', profile: 'phone', value: '(11) 98765-1122' },
      { header: 'E-mail', profile: 'email', value: 'teste@exemplo.com.br' },
    ]);
    const mappings = interpretAnchors(document.anchors, [source]);
    expect(mappings[0]?.status).toBe('not_found');
    expect(mappings[0]?.selected).toBeNull();
    const filled = fillInterpretedDocument(original, document, mappings, [source], { S: 0 });
    const outputXml = new PizZip(await filled.blob.arrayBuffer()).file('word/document.xml')?.asText() ?? '';
    expect(outputXml).toContain('[inserir dados para pagamento]');
    expect(filled.metadata.emptyTags).toContain('[inserir dados para pagamento]');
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

  it('reconhece títulos determinísticos de partes equivalentes', () => {
    expect(serviceContractProfile.classifyText('LOCATÁRIO: [Nome]')).toBe('service_provider');
    expect(serviceContractProfile.classifyText('COMPRADOR: [Nome]')).toBe('service_provider');
    expect(serviceContractProfile.classifyText('OUTORGADO: [Nome]')).toBe('service_provider');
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

import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import { readDocx } from '../readers/docxReader';
import { removeFieldHighlightsFromDocx } from '../export/docxHighlightCleaner';
import { buildDocxExportVariants, selectDocxExportVariant } from '../export/docxExportVariants';
import { applyBatchHighlightPreference } from '../export/batchHighlightExport';
import { interpretAnchors } from '../mapper/fieldMapper';
import { processBatch, buildBatchZip } from '../engine/batchProcessor';
import type { SpreadsheetSheet } from '../types';

function archiveWithDocument(documentXml: string): ArrayBuffer {
  const zip = new PizZip();
  zip.file('word/document.xml', documentXml);
  return zip.generate({ type: 'arraybuffer' });
}

function xmlFrom(buffer: ArrayBuffer): string {
  return new PizZip(buffer).file('word/document.xml')?.asText() ?? '';
}

describe('limpeza de destaques para exportação DOCX', () => {
  it('remove highlight/sombreamento apenas dos runs das âncoras e mantém texto, demais destaques e estilo', async () => {
    const originalXml = '<w:document xmlns:w="urn:w"><w:body><w:p>'
      + '<w:r><w:rPr><w:highlight w:val="yellow"/><w:shd w:fill="FFFF00"/><w:b/></w:rPr><w:t>[Nome]</w:t></w:r>'
      + '<w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t> NOTA DESTACADA</w:t></w:r>'
      + '</w:p></w:body></w:document>';
    const generatedXml = originalXml.replace('[Nome]', 'Pessoa Teste');
    const original = archiveWithDocument(originalXml);
    const generated = archiveWithDocument(generatedXml);
    const document = await readDocx(new File([original], 'highlights.docx'));
    const cleaned = removeFieldHighlightsFromDocx(original, generated, document.anchors);
    const outputXml = xmlFrom(cleaned);

    expect(outputXml).toContain('<w:t>Pessoa Teste</w:t>');
    expect(outputXml).toContain('<w:b/>');
    expect(outputXml).not.toContain('<w:highlight w:val="yellow"/><w:shd w:fill="FFFF00"/>');
    expect(outputXml).toContain('<w:highlight w:val="yellow"/></w:rPr><w:t> NOTA DESTACADA');
    expect(xmlFrom(original)).toBe(originalXml);
    expect(xmlFrom(generated)).toBe(generatedXml);
  });

  it('selects the clean version on first generation and switches losslessly between versions', async () => {
    const originalXml = '<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:rPr><w:highlight w:val="yellow"/><w:b/></w:rPr><w:t>[Campo]</w:t></w:r></w:p></w:body></w:document>';
    const filledXml = originalXml.replace('[Campo]', 'Conteúdo preenchido');
    const original = archiveWithDocument(originalXml);
    const filled = archiveWithDocument(filledXml);
    const document = await readDocx(new File([original], 'primeira-geracao.docx'));
    const filledBlob = new Blob([filled], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    const firstGeneration = await buildDocxExportVariants(original, filledBlob, document.anchors);

    expect(xmlFrom(await firstGeneration.selected.arrayBuffer())).not.toContain('<w:highlight');
    expect(xmlFrom(await selectDocxExportVariant(firstGeneration, true).arrayBuffer())).toContain('<w:highlight w:val="yellow"/>');
    expect(xmlFrom(await selectDocxExportVariant(firstGeneration, false).arrayBuffer())).not.toContain('<w:highlight');
    expect(xmlFrom(await firstGeneration.highlighted.arrayBuffer())).toContain('Conteúdo preenchido');
    expect(xmlFrom(await firstGeneration.clean.arrayBuffer())).toContain('Conteúdo preenchido');
    const nextGeneration = await buildDocxExportVariants(original, filledBlob, document.anchors);
    expect(xmlFrom(await nextGeneration.selected.arrayBuffer())).not.toContain('<w:highlight');
    expect(xmlFrom(original)).toBe(originalXml);
  });
  it('applies the same highlight preference to individual and ZIP batch documents', async () => {
    const originalXml = '<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>CONTRATADO(A): [Nome]</w:t></w:r></w:p></w:body></w:document>';
    const original = archiveWithDocument(originalXml);
    const document = await readDocx(new File([original], 'modelo.docx'));
    const rows = [{ Nome: 'Pessoa Um' }, { Nome: 'Pessoa Dois' }];
    const sheet: SpreadsheetSheet = {
      name: 'Dados', headerRowIndex: 0, headers: ['Nome'], rows, sampleRows: rows, totalRows: rows.length,
      columns: [{ id: 'Dados::0', header: 'Nome', sourceHeader: 'Nome', index: 0, profile: 'name', profileConfidence: 1, nonEmptyCount: 2 }],
    };
    const mappings = interpretAnchors(document.anchors, [sheet]);
    const batch = await processBatch({ originalBuffer: original, document, mappings, sheets: [sheet], selectedSheet: 'Dados', rowIndices: [0, 1], identifierColumn: 'Nome' });
    const kept = applyBatchHighlightPreference(batch, original, document.anchors, true);
    const cleaned = applyBatchHighlightPreference(batch, original, document.anchors, false);

    expect(new PizZip(kept.items[0]!.docxBuffer!).file('word/document.xml')?.asText()).toContain('<w:highlight w:val="yellow"/>');
    expect(new PizZip(cleaned.items[0]!.docxBuffer!).file('word/document.xml')?.asText()).not.toContain('<w:highlight');
    const zipBytes = new Uint8Array(await (await buildBatchZip(cleaned, false)).arrayBuffer());
    const zip = await (await import('jszip')).default.loadAsync(zipBytes);
    const firstDocument = await zip.file(cleaned.items[0]!.fileName)?.async('string');
    const secondDocument = await zip.file(cleaned.items[1]!.fileName)?.async('string');
    expect(firstDocument).toContain('Pessoa Um');
    expect(secondDocument).toContain('Pessoa Dois');
    expect(firstDocument).not.toContain('<w:highlight');
    expect(secondDocument).not.toContain('<w:highlight');
  });
  it('preserva quebras e conteúdo de múltiplas páginas sem impor contagem fixa', async () => {
    const pageParagraphs = Array.from({ length: 7 }, (_, index) => `<w:p><w:r><w:t>Página sintética ${index + 1} [Campo]</w:t></w:r>${index < 6 ? '<w:r><w:br w:type="page"/></w:r>' : ''}</w:p>`).join('');
    const originalXml = `<w:document xmlns:w="urn:w"><w:body>${pageParagraphs}</w:body></w:document>`;
    const generatedXml = originalXml.replace(/\[Campo\]/g, 'Valor');
    const original = archiveWithDocument(originalXml);
    const generated = archiveWithDocument(generatedXml);
    const document = await readDocx(new File([original], 'multipagina.docx'));
    const cleanedXml = xmlFrom(removeFieldHighlightsFromDocx(original, generated, document.anchors));

    expect((cleanedXml.match(/w:type="page"/g) ?? []).length).toBe(6);
    for (let index = 1; index <= 7; index += 1) expect(cleanedXml).toContain(`Página sintética ${index} Valor`);
  });
});

import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';
import { FieldMapping, InterpretationMapping, SpreadsheetSheet, StructuredDocument } from '../types';
import { locateTextRange, xmlTextForAnchor } from '../readers/docxReader';

export interface FillMetadata {
  filledTags: string[];
  emptyTags: string[];
  unusedColumns: string[];
  anchorSources?: Array<{ anchorId: string; sourceSheet: string | null; sourceColumn: string | null; value: string; status: string }>;
}
export interface FillResult { blob: Blob; metadata: FillMetadata }

export function fillDocx(
  originalBuffer: ArrayBuffer,
  mappings: readonly FieldMapping[],
  row: Readonly<Record<string, unknown>>,
  headers: readonly string[],
): FillResult {
  try {
    const data: Record<string, string> = {};
    const usedColumns = new Set<string>();
    const filledTags: string[] = [];
    const emptyTags: string[] = [];
    for (const mapping of mappings) {
      const rawValue = mapping.sourceColumn ? row[mapping.sourceColumn] : undefined;
      const value = rawValue === null || rawValue === undefined ? '' : String(rawValue);
      data[mapping.targetField] = value;
      if (mapping.sourceColumn) usedColumns.add(mapping.sourceColumn);
      (value.length > 0 ? filledTags : emptyTags).push(mapping.marker);
    }
    let zip = new PizZip(originalBuffer);
    for (const delimiters of [{ start: '{{', end: '}}' }, { start: '[[', end: ']]' }]) {
      const doc = new Docxtemplater(zip, {
        delimiters,
        paragraphLoop: true,
        linebreaks: true,
        nullGetter: () => '',
        errorLogging: false,
      });
      doc.render(data);
      zip = doc.getZip();
    }
    const output = zip.generate({ type: 'arraybuffer', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    return {
      blob: new Blob([output], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
      metadata: { filledTags, emptyTags, unusedColumns: headers.filter((header) => !usedColumns.has(header)) },
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Erro desconhecido.';
    throw new Error(`Não foi possível gerar o DOCX. Verifique se os marcadores estão bem formados. ${detail}`);
  }
}

export function transformDatePart(value: string, transform: 'day' | 'month_name'): string {
  const match = /^\s*(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})\s*$/.exec(value);
  if (!match) return '';
  const day = Number(match[1]); const month = Number(match[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return '';
  return transform === 'day' ? String(day).padStart(2, '0') : new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2020, month - 1, 1)));
}

function escapeRtf(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/{/g, '\\{').replace(/}/g, '\\}')
    .replace(/\r?\n/g, '\\line ')
    .replace(/[^\x00-\x7f]/g, (character) => `\\u${character.charCodeAt(0) > 32767 ? character.charCodeAt(0) - 65536 : character.charCodeAt(0)}?`);
}

export function fillTextTemplate(
  originalBuffer: ArrayBuffer,
  sourceDocument: StructuredDocument,
  mappings: readonly InterpretationMapping[],
  sheets: readonly SpreadsheetSheet[],
  selectedRows: Readonly<Record<string, number>>,
): FillResult {
  if (sourceDocument.fileFormat !== 'txt' && sourceDocument.fileFormat !== 'rtf') throw new Error('O preenchimento textual aceita somente modelos .txt e .rtf.');
  const raw = sourceDocument.fileFormat === 'rtf' ? new TextDecoder('windows-1252').decode(originalBuffer) : new TextDecoder('utf-8', { fatal: true }).decode(originalBuffer);
  const used = new Set<string>(); const filledTags: string[] = []; const emptyTags: string[] = [];
  const anchorSources: NonNullable<FillMetadata['anchorSources']> = [];
  const replacements: Array<{ anchor: InterpretationMapping['anchor']; value: string }> = [];
  for (const mapping of mappings) {
    const allowed = mapping.status === 'auto_approved' || mapping.status === 'manual_confirmed';
    const candidate = mapping.selected;
    const pieces = (mapping.sourceColumns ?? []).map((source) => {
      const sheet = sheets.find((item) => item.name === source.sheetName);
      const rawValue = String(sheet?.rows[selectedRows[source.sheetName] ?? 0]?.[source.columnKey] ?? '').trim();
      if (rawValue) used.add(source.columnId);
      return { value: rawValue ? `${source.prefix ?? ''}${rawValue}` : '', separator: source.separator ?? ', ' };
    }).filter((item) => item.value);
    const composed = pieces.reduce((result, piece) => result ? `${result}${piece.separator}${piece.value}` : piece.value, '');
    const sheet = candidate ? sheets.find((item) => item.name === candidate.sheetName) : undefined;
    const rawValue = candidate ? String(sheet?.rows[selectedRows[candidate.sheetName] ?? 0]?.[candidate.columnKey] ?? '') : '';
    const value = mapping.sourceColumns?.length ? composed : mapping.transform ? transformDatePart(rawValue, mapping.transform) : rawValue;
    const canFill = allowed && (!mapping.anchor.protectedFixed || mapping.protectedAuthorized) && (!!candidate || !!mapping.sourceColumns?.length);
    if (candidate && canFill) used.add(candidate.columnId);
    if (canFill) replacements.push({ anchor: mapping.anchor, value: sourceDocument.fileFormat === 'rtf' ? escapeRtf(value) : value });
    (canFill && value.length ? filledTags : emptyTags).push(mapping.anchor.sourceText || `[${mapping.anchor.label}]`);
    anchorSources.push({ anchorId: mapping.anchor.id, sourceSheet: candidate?.sheetName ?? mapping.sourceColumns?.[0]?.sheetName ?? null, sourceColumn: mapping.sourceColumns?.map((item) => item.column).join(' + ') ?? candidate?.column ?? null, value: canFill ? value : '', status: mapping.protectedAuthorized && canFill ? 'manual_protected_authorized' : mapping.status });
  }
  let blob: Blob;
  if (sourceDocument.fileFormat === 'rtf') {
    const original = new Uint8Array(originalBuffer); const parts: Uint8Array[] = []; let cursor = 0;
    for (const entry of replacements.sort((a, b) => a.anchor.start - b.anchor.start)) {
      parts.push(original.slice(cursor, entry.anchor.start), new TextEncoder().encode(entry.value)); cursor = entry.anchor.end;
    }
    parts.push(original.slice(cursor));
    const length = parts.reduce((sum, part) => sum + part.length, 0); const output = new Uint8Array(length); let offset = 0;
    for (const part of parts) { output.set(part, offset); offset += part.length; }
    blob = new Blob([output], { type: 'application/rtf' });
  } else {
    let output = raw;
    for (const entry of replacements.sort((a, b) => b.anchor.start - a.anchor.start)) output = `${output.slice(0, entry.anchor.start)}${entry.value}${output.slice(entry.anchor.end)}`;
    blob = new Blob([output], { type: 'text/plain;charset=utf-8' });
  }
  return { blob, metadata: { filledTags, emptyTags, unusedColumns: sheets.flatMap((item) => item.columns.filter((column) => !used.has(column.id) && String(item.rows[selectedRows[item.name] ?? 0]?.[column.header] ?? '').trim()).map((column) => `${item.name} · ${column.sourceHeader}`)), anchorSources } };
}

export function fillInterpretedDocument(
  originalBuffer: ArrayBuffer, sourceDocument: StructuredDocument, mappings: readonly InterpretationMapping[],
  sheets: readonly SpreadsheetSheet[], selectedRows: Readonly<Record<string, number>>,
): FillResult {
  return sourceDocument.fileFormat === 'txt' || sourceDocument.fileFormat === 'rtf'
    ? fillTextTemplate(originalBuffer, sourceDocument, mappings, sheets, selectedRows)
    : fillInterpretedDocx(originalBuffer, sourceDocument, mappings, sheets, selectedRows);
}

function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function fillInterpretedDocx(
  originalBuffer: ArrayBuffer,
  sourceDocument: StructuredDocument,
  mappings: readonly InterpretationMapping[],
  sheets: readonly SpreadsheetSheet[],
  selectedRows: Readonly<Record<string, number>>,
): FillResult {
  try {
    const knownAnchorIds = new Set(sourceDocument.anchors.map((anchor) => anchor.id));
    const zip = new PizZip(originalBuffer);
    const grouped = new Map<string, Array<{ mapping: InterpretationMapping; value: string }>>();
    const usedColumnIds = new Set<string>();
    const filledTags: string[] = [];
    const emptyTags: string[] = [];
    const anchorSources: NonNullable<FillMetadata['anchorSources']> = [];
    for (const mapping of mappings) {
      if (!knownAnchorIds.has(mapping.anchor.id)) throw new Error(`A âncora ${mapping.anchor.id} não pertence ao documento carregado.`);
      if ((mapping.anchor.protectedFixed && !mapping.protectedAuthorized) || (mapping.status !== 'auto_approved' && mapping.status !== 'manual_confirmed')) {
        emptyTags.push(mapping.anchor.sourceText || `[${mapping.anchor.label}]`);
        anchorSources.push({ anchorId: mapping.anchor.id, sourceSheet: null, sourceColumn: null, value: '', status: mapping.status });
        continue;
      }
      const candidate = mapping.selected;
      const sourceSheet = candidate ? sheets.find((sheet) => sheet.name === candidate.sheetName) : undefined;
      const rowIndex = candidate ? selectedRows[candidate.sheetName] ?? 0 : -1;
      const row = sourceSheet?.rows[rowIndex];
      const componentValues = (mapping.sourceColumns ?? []).map((source) => {
        const sourceSheet = sheets.find((item) => item.name === source.sheetName);
        const sourceRow = sourceSheet?.rows[selectedRows[source.sheetName] ?? 0];
        const cell = String(sourceRow?.[source.columnKey] ?? '').trim();
        if (!cell) return { value: '', separator: source.separator ?? ', ' };
        usedColumnIds.add(source.columnId);
        return { value: `${source.prefix ?? ''}${cell}`, separator: source.separator ?? ', ' };
      });
      const composed = componentValues.filter((item) => item.value).reduce((result, item) => result ? `${result}${item.separator}${item.value}` : item.value, '');
      const rawValue = candidate && row ? String(row[candidate.columnKey] ?? '') : '';
      const value = mapping.sourceColumns?.length ? composed : mapping.transform ? transformDatePart(rawValue, mapping.transform) : rawValue;
      const tag = mapping.anchor.sourceText || `[${mapping.anchor.label}]`;
      if (mapping.semanticKey === 'pix' && !value.trim()) {
        emptyTags.push(tag);
        anchorSources.push({ anchorId: mapping.anchor.id, sourceSheet: candidate?.sheetName ?? null, sourceColumn: candidate?.column ?? null, value: '', status: 'empty_cell' });
        continue;
      }
      if (candidate) usedColumnIds.add(candidate.columnId);
      if (value.length) filledTags.push(tag); else emptyTags.push(tag);
      anchorSources.push({ anchorId: mapping.anchor.id, sourceSheet: candidate?.sheetName ?? mapping.sourceColumns?.[0]?.sheetName ?? null, sourceColumn: mapping.sourceColumns?.map((source) => source.column).join(' + ') ?? candidate?.column ?? null, value, status: mapping.protectedAuthorized ? 'manual_protected_authorized' : mapping.status });
      const key = `${mapping.anchor.xmlPart}::${mapping.anchor.paragraphIndex}`;
      const entries = grouped.get(key) ?? [];
      entries.push({ mapping, value });
      grouped.set(key, entries);
    }
    for (const entries of grouped.values()) {
      const first = entries[0].mapping.anchor;
      const xmlObject = zip.file(first.xmlPart);
      if (!xmlObject) throw new Error(`Parte XML ausente no DOCX: ${first.xmlPart}.`);
      let xml = xmlObject.asText();
      const found = xmlTextForAnchor(xml, first.paragraphIndex);
      if (!found) throw new Error(`Parágrafo da âncora ${first.id} não foi localizado no DOCX.`);
      let paragraphXml = found.paragraphXml;
      const replacements = entries.map(({ mapping, value }) => {
        const anchor = mapping.anchor;
        const ranges = locateTextRange(paragraphXml, anchor.start, anchor.end);
        if (!ranges.length && !anchor.insertion) throw new Error(`Posição XML da âncora ${anchor.id} não foi localizada.`);
        return { anchor, value: escapeXmlText(value), ranges };
      }).sort((a, b) => b.anchor.start - a.anchor.start);
      for (const replacement of replacements) {
        const ranges = replacement.ranges;
        if (ranges.length === 0 && replacement.anchor.insertion) {
          paragraphXml = paragraphXml.replace('</w:p>', `<w:r><w:t xml:space="preserve">${replacement.value}</w:t></w:r></w:p>`);
          continue;
        }
        for (let index = ranges.length - 1; index >= 0; index -= 1) {
          const range = ranges[index];
          const replacementText = index === 0 ? replacement.value : '';
          paragraphXml = `${paragraphXml.slice(0, range.xmlStart)}${replacementText}${paragraphXml.slice(range.xmlEnd)}`;
        }
      }
      xml = `${xml.slice(0, found.paragraphStart)}${paragraphXml}${xml.slice(found.paragraphStart + found.paragraphXml.length)}`;
      zip.file(first.xmlPart, xml);
    }
    const unusedColumns = sheets.flatMap((sheet) => sheet.columns.filter((column) => !usedColumnIds.has(column.id) && String(sheet.rows[selectedRows[sheet.name] ?? 0]?.[column.header] ?? '').trim())
      .map((column) => `${sheet.name} · ${column.sourceHeader}`));
    const output = zip.generate({ type: 'arraybuffer', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    return { blob: new Blob([output], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), metadata: { filledTags, emptyTags, unusedColumns, anchorSources } };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Erro desconhecido.';
    throw new Error(`Falha ao preencher apenas as âncoras aprovadas do DOCX. ${detail}`);
  }
}

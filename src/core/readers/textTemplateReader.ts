import { DocumentAnchor, DocumentBlock, ParsedDocumentField, ReaderError, StructuredDocument } from '../types';
import { readDocx } from './docxReader';

export function visibleRtf(raw: string): string {
  return raw.replace(/\\'[\da-fA-F]{2}/g, ' ').replace(/\\u-?\d+\??/g, ' ').replace(/\\[a-zA-Z]+-?\d* ?/g, ' ').replace(/[{}]/g, '').replace(/\\\\/g, '\\').replace(/\\~/g, ' ');
}

export async function readTextTemplate(file: File): Promise<StructuredDocument> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'doc') throw new ReaderError('UNSUPPORTED_TEMPLATE', 'O formato .doc binário antigo não é suportado pelo navegador. Salve o arquivo como .docx, .txt ou .rtf simples.');
  if (!extension || !['txt', 'rtf'].includes(extension)) throw new ReaderError('UNSUPPORTED_FILE', 'O destino aceita .docx, .txt ou .rtf simples.');
  if (!file.size) throw new ReaderError('EMPTY_FILE', 'O modelo de texto está vazio.');
  let raw: string;
  try { raw = extension === 'rtf' ? new TextDecoder('windows-1252').decode(await file.arrayBuffer()) : new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new ReaderError('CORRUPTED_FILE', 'Não foi possível decodificar o arquivo de texto.'); }
  if (extension === 'rtf' && !/^\s*\{\\rtf/i.test(raw)) throw new ReaderError('CORRUPTED_FILE', 'O arquivo .rtf não possui o cabeçalho RTF esperado.');
  const searchable = extension === 'rtf' ? raw : raw;
  const anchors: DocumentAnchor[] = [];
  const pattern = /\{\{\s*([^{}]+?)\s*\}\}|\[\[\s*([^\[\]]+?)\s*\]\]|\[(?!\[)([^\[\]]{1,100})\](?!\])/g;
  for (const match of searchable.matchAll(pattern)) {
    const start = match.index ?? 0; const sourceText = match[0];
    anchors.push({ id: `${extension}#a${anchors.length}`, label: (match[1] ?? match[2] ?? match[3] ?? '').trim(), sourceText, kind: match[1] !== undefined ? 'legacy_curly' : match[2] !== undefined ? 'legacy_square' : 'bracket', section: 'general', xmlPart: 'text', paragraphIndex: searchable.slice(0, start).split(/\r?\n/).length - 1, start, end: start + sourceText.length, insertion: false, protectedFixed: false, groupId: `text:${(match[1] ?? match[2] ?? match[3] ?? '').trim().toLowerCase()}` });
  }
  const visible = extension === 'rtf' ? visibleRtf(raw) : raw;
  const blocks: DocumentBlock[] = visible.split(/\r?\n/).map((line, index) => ({ id: `${extension}#p${index}`, xmlPart: 'text', paragraphIndex: index, kind: 'paragraph', section: 'general', text: line, anchors: anchors.filter((anchor) => anchor.paragraphIndex === index), fixedText: [{ text: line, protected: true }] }));
  const fieldsByText = new Map<string, ParsedDocumentField>();
  for (const anchor of anchors) {
    const previous = fieldsByText.get(anchor.sourceText);
    if (previous) previous.occurrences += 1;
    else fieldsByText.set(anchor.sourceText, { marker: anchor.sourceText, name: anchor.label, syntax: anchor.kind === 'legacy_curly' ? '{{}}' : '[[]]', occurrences: 1 });
  }
  return { fileName: file.name, text: visible, fields: [...fieldsByText.values()], blocks, anchors, fileFormat: extension as 'txt' | 'rtf' };
}

export async function readTemplateFile(file: File): Promise<StructuredDocument> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'docx') {
    const document = await readDocx(file);
    return { ...document, fileFormat: 'docx' };
  }
  return readTextTemplate(file);
}

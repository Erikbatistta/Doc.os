import PizZip from 'pizzip';
import { AnchorKind, DocumentAnchor, DocumentBlock, DocumentSection, ParsedDocumentField, ReaderError, StructuredDocument } from '../types';
import { serviceContractProfile } from '../profiles/serviceContractProfile';
import { normalizeSemanticText, resolveSemanticConcept } from '../catalog/semanticDictionary';

interface XmlRun { decodedStart: number; decodedEnd: number; xmlContentStart: number; xmlContentEnd: number; raw: string }
const entityPattern = /&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);|[\s\S]/gi;
function decodeEntity(value: string): string {
  if (!value.startsWith('&')) return value;
  const body = value.slice(1, -1);
  if (body === 'amp') return '&'; if (body === 'lt') return '<'; if (body === 'gt') return '>';
  if (body === 'quot') return '"'; if (body === 'apos') return "'";
  const numeric = body.startsWith('#x') ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
  return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : value;
}
function readParagraph(paragraphXml: string): { text: string; runs: XmlRun[] } {
  const runs: XmlRun[] = [];
  let text = '';
  const contentTag = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(?:br|cr)(?:\s[^>]*)?\s*\/>|<w:tab(?:\s[^>]*)?\s*\/>/g;
  for (const match of paragraphXml.matchAll(contentTag)) {
    const tagStart = match.index ?? 0;
    const openEnd = paragraphXml.indexOf('>', tagStart) + 1;
    const decodedStart = text.length;
    if (match[1] !== undefined) {
      const content = match[1];
      for (const token of content.matchAll(entityPattern)) text += decodeEntity(token[0]);
      runs.push({ decodedStart, decodedEnd: text.length, xmlContentStart: openEnd, xmlContentEnd: openEnd + content.length, raw: content });
    } else {
      text += match[0].includes('tab') ? '\t' : '\n';
      runs.push({ decodedStart, decodedEnd: text.length, xmlContentStart: tagStart, xmlContentEnd: openEnd, raw: '' });
    }
  }
  return { text, runs };
}

function anchorsFor(text: string, xmlPart: string, paragraphIndex: number, section: DocumentSection, previousSection: DocumentSection): DocumentAnchor[] {
  const anchors: DocumentAnchor[] = [];
  const pattern = /\{\{\s*([^{}]+?)\s*\}\}|\[\[\s*([^\[\]]+?)\s*\]\]|\[(?!\[)([^\[\]]{1,100})\](?!\])|(?:\d{1,2}|_{2,})\s*\/\s*_{2,}\s*\/\s*_{2,}|_{2,}|\.{3,}/g;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    const sourceText = match[0];
    if (/^_{10,}$/.test(sourceText)) continue;
    const kind: AnchorKind = match[1] !== undefined ? 'legacy_curly' : match[2] !== undefined ? 'legacy_square' : match[3] !== undefined ? 'bracket' : sourceText.includes('/') ? 'date_blank' : sourceText.startsWith('_') ? 'underscore' : 'dot_line';
    const explicitLabel = match[1] ?? match[2] ?? match[3];
    const label = (explicitLabel ?? inferNearbyLabel(text, start) ?? sourceText).trim();
    const end = start + sourceText.length;
    const precedingLabel = immediatePrecedingLabel(text, start);
    const anchorSection = serviceContractProfile.classifyAnchorSection(text, start, end, section, previousSection);
    const protectedReason = anchorSection === 'witnesses' ? 'witness_block' : anchorSection === 'clauses' ? 'fixed_clause' : anchorSection === 'contracting_party' ? 'contracting_party' : anchorSection === 'representative' ? 'representative' : undefined;
    const localContext = precedingLabel;
    const semanticKey = contextualSemanticKey(label, localContext);
    anchors.push({ id: `${xmlPart}#p${paragraphIndex}#a${anchors.length}`, label, precedingLabel, semanticKey, sourceText, kind, section: anchorSection, xmlPart, paragraphIndex, start, end, insertion: false, protectedFixed: !!protectedReason, protectionReason: protectedReason });
  }
  if (!anchors.length) {
    const emptyLabel = /\b(nome(?: completo)?|CPF|CNPJ|RG|CEP|telefone|celular|e-?mail|banco|ag[eê]ncia|conta|chave PIX|PIX|endereço|representante legal|contratado|prestador|local do evento|valor|data)\s*(?:n[ºo°.]?\s*)?[:\-]?\s*$/i.exec(text);
    if (emptyLabel) {
      const start = text.length;
      const label = emptyLabel[1];
      const precedingLabel = immediatePrecedingLabel(text, start);
      const anchorSection = serviceContractProfile.classifyAnchorSection(text, start, start, section, previousSection);
      const protectionReason = anchorSection === 'witnesses' ? 'witness_block' : anchorSection === 'clauses' ? 'fixed_clause' : anchorSection === 'contracting_party' ? 'contracting_party' : anchorSection === 'representative' ? 'representative' : undefined;
      anchors.push({ id: `${xmlPart}#p${paragraphIndex}#a0`, label, precedingLabel, semanticKey: contextualSemanticKey(label, precedingLabel), sourceText: '', kind: 'empty_after_label', section: anchorSection, xmlPart, paragraphIndex, start, end: start, insertion: true, protectedFixed: !!protectionReason, protectionReason });
    }
  }
  return anchors;
}

function contextualSemanticKey(label: string, context: string): string | undefined {
  const normalizedContext = normalizeSemanticText(context);
  // Explicit identity context immediately before an anchor wins over nearby
  // payment wording in the same paragraph, regardless of the marker wording.
  if (/\bcpf\b/u.test(normalizedContext)) return 'cpf';
  if (/\b(rg|identidade|registro geral)\b/u.test(normalizedContext)) return 'rg';
  if (/\bchave pix\b|\bpix\b/u.test(normalizedContext)) return 'pix';
  if (/dados bancarios|informacoes bancarias|conta bancaria|chave pix|\bpix\b|dados para pagamento/u.test(normalizedContext)) return 'dados_bancarios_pix';
  const lateNormalizedLabel = normalizeSemanticText(label);
  const lateGenericLabel = ['numero', 'n', 'valor', 'texto'].includes(lateNormalizedLabel) || /n[\u00ba\u00b0]/u.test(lateNormalizedLabel);
  const explicitConcept = lateGenericLabel ? undefined : resolveSemanticConcept(label)?.key;
  if (explicitConcept) return explicitConcept;
  const normalized = normalizeSemanticText(`${context} ${label}`);
  if (/\bcpf\b/u.test(normalized)) return 'cpf';
  if (/\b(rg|identidade|registro geral)\b/u.test(normalized)) return 'rg';
  if (/\b(e mail|email)\b/u.test(normalized)) return 'email';
  if (/\b(telefone|celular|whatsapp)\b/u.test(normalized)) return 'phone';
  if (/\b(em ate|prazo|dias uteis|data limite)\b/u.test(normalized)) return 'prazo_dias';
  if (/\b(valor|remuneracao|pagamento|preco|cache)\b/u.test(normalized)) return 'currency';
  if (/representante legal|nome do representante|representante da contratante/u.test(normalized)) return 'representative_name';
  if (/(em ate|prazo|dias uteis|data limite).{0,35}(numero|dia|dias uteis)|dias uteis/u.test(normalized)) return 'prazo_dias';
  return resolveSemanticConcept(label)?.key;
}

function immediatePrecedingLabel(text: string, start: number): string {
  const prefix = text.slice(Math.max(0, start - 60), start);
  const lineBreak = prefix.lastIndexOf('\n');
  const currentSegment = lineBreak >= 0 ? prefix.slice(lineBreak + 1) : prefix;
  const segment = currentSegment.trim() ? currentSegment : lineBreak >= 0 ? prefix.slice(0, lineBreak) : prefix;
  const hardBoundary = Math.max(segment.lastIndexOf(']'), segment.lastIndexOf(','), segment.lastIndexOf(';'));
  let label = segment.slice(hardBoundary + 1);
  const colon = label.lastIndexOf(':');
  if (colon >= 0 && label.slice(colon + 1).trim()) label = label.slice(colon + 1);
  return label.trim();
}

function inferNearbyLabel(text: string, start: number): string | null {
  const prefix = text.slice(Math.max(0, start - 100), start);
  const afterDelimiter = /(?:^|[;:\n])\s*([^;:\n]{1,70}?)\s*[:\-]\s*$/u.exec(prefix);
  if (afterDelimiter?.[1]?.trim()) return afterDelimiter[1].trim();
  const formal = /(?:nome(?: completo)?|CPF|CNPJ|RG|CEP|telefone|celular|e-?mail|banco|ag[eê]ncia|conta|chave PIX|PIX|endereço|representante legal|contratado|prestador|local do evento|valor(?: do serviço)?|data(?: do evento)?)\s*(?:n[ºo°.]?\s*)?$/i.exec(prefix);
  return formal?.[0]?.trim() ?? null;
}

function protectedParts(text: string, anchors: readonly DocumentAnchor[]): Array<{ text: string; protected: true }> {
  const result: Array<{ text: string; protected: true }> = [];
  let cursor = 0;
  for (const anchor of anchors) {
    if (anchor.start > cursor) result.push({ text: text.slice(cursor, anchor.start), protected: true });
    cursor = Math.max(cursor, anchor.end);
  }
  if (cursor < text.length) result.push({ text: text.slice(cursor), protected: true });
  return result;
}

function inTable(xml: string, position: number): boolean {
  const before = xml.slice(0, position);
  return (before.match(/<w:tbl(?:\s|>)/g)?.length ?? 0) > (before.match(/<\/w:tbl>/g)?.length ?? 0);
}

export async function readDocx(file: File): Promise<StructuredDocument> {
  if (!file.name.toLowerCase().endsWith('.docx')) throw new ReaderError('UNSUPPORTED_FILE', 'Formato não suportado. Selecione um .docx.');
  if (!file.size) throw new ReaderError('EMPTY_FILE', 'O documento selecionado está vazio.');
  try {
    const zip = new PizZip(await file.arrayBuffer());
    if (!zip.file('word/document.xml')) throw new ReaderError('CORRUPTED_FILE', 'O documento não contém word/document.xml válido.');
    const paths = Object.keys(zip.files).filter((path) => /^word\/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml$/i.test(path));
    const blocks: DocumentBlock[] = [];
    const allAnchors: DocumentAnchor[] = [];
    const allText: string[] = [];
    for (const xmlPart of paths) {
      const xml = zip.file(xmlPart)?.asText() ?? '';
      const partType = /^word\/header/i.test(xmlPart) ? 'header' : /^word\/footer/i.test(xmlPart) ? 'footer' : 'paragraph';
      let currentSection: DocumentSection = 'general';
      let paragraphIndex = 0;
      const paragraphPattern = /<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
      for (const match of xml.matchAll(paragraphPattern)) {
        const paragraphXml = match[0];
        const parsed = readParagraph(paragraphXml);
        const section: DocumentSection = serviceContractProfile.classifyText(parsed.text, currentSection) ?? currentSection;
        if (section !== 'general') currentSection = section;
        const kind = partType === 'header' || partType === 'footer' ? partType : inTable(xml, match.index ?? 0) ? 'table_cell' : 'paragraph';
        const standaloneTableLabel = kind === 'table_cell' && /^\s*(?:nome(?: completo)?|CPF|CNPJ|RG|CEP|telefone|celular|e-?mail|banco|ag[eê]ncia|conta|chave PIX|PIX|endereço|representante legal|contratado|prestador|local do evento|valor|data)\s*(?:n[ºo°.]?\s*)?:?\s*$/i.test(parsed.text);
        let anchors = standaloneTableLabel ? [] : anchorsFor(parsed.text, xmlPart, paragraphIndex, section, currentSection);
        if (!anchors.length && !parsed.text.trim() && kind === 'table_cell') {
          const previous = blocks[blocks.length - 1];
          const priorLabel = previous?.xmlPart === xmlPart && previous.kind === 'table_cell'
            ? /\b(nome(?: completo)?|CPF|CNPJ|RG|CEP|telefone|celular|e-?mail|banco|ag[eê]ncia|conta|chave PIX|PIX|endereço|representante legal|contratado|prestador|local do evento|valor|data)\s*(?:n[ºo°.]?\s*)?[:\-]?\s*$/i.exec(previous.text)
            : null;
          if (priorLabel) anchors = [{ id: `${xmlPart}#p${paragraphIndex}#a0`, label: priorLabel[1], sourceText: '', kind: 'empty_after_label', section, xmlPart, paragraphIndex, start: 0, end: 0, insertion: true, protectedFixed: section === 'witnesses' || section === 'clauses' || section === 'contracting_party' || section === 'representative', protectionReason: section === 'witnesses' ? 'witness_block' : section === 'clauses' ? 'fixed_clause' : section === 'contracting_party' ? 'contracting_party' : section === 'representative' ? 'representative' : undefined }];
        }
        const block: DocumentBlock = { id: `${xmlPart}#p${paragraphIndex}`, xmlPart, paragraphIndex, kind, section, text: parsed.text, anchors, fixedText: protectedParts(parsed.text, anchors) };
        blocks.push(block); allAnchors.push(...anchors);
        if (parsed.text.trim()) allText.push(parsed.text);
        paragraphIndex += 1;
      }
    }
    const suppressed = new Set<string>();
    for (let index = 0; index < blocks.length - 1; index += 1) {
      const block = blocks[index];
      const next = blocks[index + 1];
      if (block.xmlPart === next.xmlPart && next.paragraphIndex === block.paragraphIndex + 1 && next.text.trim()) {
        const labels = block.anchors.filter((anchor) => anchor.kind === 'empty_after_label');
        if (labels.length) {
          labels.forEach((anchor) => suppressed.add(anchor.id));
          block.anchors = block.anchors.filter((anchor) => anchor.kind !== 'empty_after_label');
          block.fixedText = protectedParts(block.text, block.anchors);
        }
      }
    }
    if (suppressed.size) for (let index = allAnchors.length - 1; index >= 0; index -= 1) if (suppressed.has(allAnchors[index].id)) allAnchors.splice(index, 1);
    const repeatedGroups = new Map<string, string>();
    for (const anchor of allAnchors) {
      const normalizedLabel = normalizeSemanticText(anchor.label);
      const samePartySignature = anchor.section === 'signatures' && normalizedLabel.includes('nome')
        ? 'service_provider_signature' : anchor.section;
      const scope = anchor.section === 'service_provider' && normalizedLabel.includes('nome') ? 'service_provider_signature' : samePartySignature;
      const semantic = anchor.semanticKey ?? normalizedLabel;
      const key = `${scope}::${semantic}::${normalizedLabel}`;
      const groupId = repeatedGroups.get(key) ?? `group:${key}`;
      repeatedGroups.set(key, groupId);
      anchor.groupId = groupId;
    }
    const fieldsByText = new Map<string, ParsedDocumentField>();
    for (const anchor of allAnchors) {
      const key = anchor.sourceText || `[${anchor.label}]`;
      const prior = fieldsByText.get(key);
      if (prior) prior.occurrences += 1;
      else fieldsByText.set(key, { marker: key, name: anchor.label, syntax: anchor.kind === 'legacy_curly' ? '{{}}' : '[[]]', occurrences: 1 });
    }
    return { fileName: file.name, text: allText.join('\n'), fields: [...fieldsByText.values()], blocks, anchors: allAnchors, fileFormat: 'docx' };
  } catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError('CORRUPTED_FILE', 'Não foi possível inspecionar a estrutura XML do DOCX. Verifique se o arquivo está íntegro.');
  }
}

export function xmlTextForAnchor(xml: string, paragraphIndex: number): { paragraphXml: string; paragraphStart: number } | null {
  let index = 0;
  const paragraphPattern = /<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
  for (const match of xml.matchAll(paragraphPattern)) {
    if (index === paragraphIndex) return { paragraphXml: match[0], paragraphStart: match.index ?? 0 };
    index += 1;
  }
  return null;
}

export function locateTextRange(paragraphXml: string, start: number, end: number): Array<{ xmlStart: number; xmlEnd: number; textStart: number; textEnd: number }> {
  const runs = readParagraph(paragraphXml).runs;
  const result: Array<{ xmlStart: number; xmlEnd: number; textStart: number; textEnd: number }> = [];
  for (const run of runs) {
    const left = Math.max(start, run.decodedStart);
    const right = Math.min(end, run.decodedEnd);
    if (left < right || (start === end && start >= run.decodedStart && start <= run.decodedEnd)) {
      const localStart = left - run.decodedStart;
      const localEnd = right - run.decodedStart;
      const rawStart = rawOffsetForDecoded(run.raw, localStart);
      const rawEnd = rawOffsetForDecoded(run.raw, localEnd);
      result.push({ xmlStart: run.xmlContentStart + rawStart, xmlEnd: run.xmlContentStart + rawEnd, textStart: left, textEnd: right });
    }
  }
  return result;
}

function rawOffsetForDecoded(raw: string, decodedIndex: number): number {
  if (decodedIndex <= 0) return 0;
  let decoded = 0;
  for (const token of raw.matchAll(entityPattern)) {
    if (decoded >= decodedIndex) return token.index ?? raw.length;
    decoded += decodeEntity(token[0]).length;
    if (decoded >= decodedIndex) return (token.index ?? 0) + token[0].length;
  }
  return raw.length;
}

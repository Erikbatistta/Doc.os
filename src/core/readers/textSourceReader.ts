import Papa from 'papaparse';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ParsedSpreadsheet, ReaderError } from '../types';
import { readSpreadsheet, spreadsheetFromMatrix } from './spreadsheetReader';

function parseText(text: string, fileName: string): ParsedSpreadsheet {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n').map((line) => line.trim()).filter(Boolean);
  const keyValues = lines.map((line) => {
    const match = /^\s*([^:=;|\t]{1,120})\s*[:=]\s*(.*)\s*$/.exec(line);
    return match ? [match[1]!.trim(), match[2]!.trim()] : null;
  });
  if (lines.length && keyValues.filter(Boolean).length >= Math.ceil(lines.length * 0.6)) {
    const pairs = keyValues.filter((item): item is string[] => item !== null);
    return spreadsheetFromMatrix(fileName, [pairs.map((item) => item[0]), pairs.map((item) => item[1])], 'Texto');
  }
  const parsed = Papa.parse<string[]>(normalized, { delimiter: '', skipEmptyLines: true });
  if (parsed.errors.length === 0 && parsed.data.length > 1 && Math.max(...parsed.data.map((row) => row.length)) > 1) return spreadsheetFromMatrix(fileName, parsed.data, 'Texto');
  if (!lines.length) throw new ReaderError('EMPTY_DATA', 'O arquivo de texto está vazio ou não contém linhas úteis.');
  return spreadsheetFromMatrix(fileName, [['Texto'], ...lines.map((line) => [line])], 'Texto');
}

async function readPdfText(buffer: ArrayBuffer, fileName: string): Promise<ParsedSpreadsheet> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  let pdf: Awaited<typeof loadingTask.promise> | null = null;
  try {
    pdf = await loadingTask.promise;
    const allLines: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const grouped = new Map<number, Array<{ x: number; text: string }>>();
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const y = Math.round(item.transform[5] / 3) * 3;
        const items = grouped.get(y) ?? [];
        items.push({ x: item.transform[4], text: item.str }); grouped.set(y, items);
      }
      const pageLines = [...grouped].sort((a, b) => b[0] - a[0]).map(([, items]) => items.sort((a, b) => a.x - b.x).map((item) => item.text).join(' ').trim()).filter(Boolean);
      allLines.push(...pageLines);
    }
    if (!allLines.join('').trim()) throw new ReaderError('NO_TEXT_LAYER', 'Este PDF não possui camada de texto selecionável. Use o Digitalizador e execute o OCR revisável antes de importar o texto.');
    return parseText(allLines.join('\n'), fileName);
  } catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError('CORRUPTED_FILE', 'Não foi possível ler a camada de texto do PDF. O arquivo pode estar protegido, corrompido ou usar uma estrutura não suportada.');
  } finally { await loadingTask.destroy(); }
}

export async function readTextSource(file: File): Promise<ParsedSpreadsheet> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!extension || !['txt', 'pdf'].includes(extension)) throw new ReaderError('UNSUPPORTED_FILE', 'A origem textual aceita .txt ou .pdf com texto selecionável.');
  if (!file.size) throw new ReaderError('EMPTY_FILE', 'O arquivo de origem está vazio.');
  const buffer = await file.arrayBuffer();
  if (extension === 'pdf') return readPdfText(buffer, file.name);
  try { return parseText(new TextDecoder('utf-8', { fatal: true }).decode(buffer), file.name); }
  catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError('CORRUPTED_FILE', 'O TXT não está em UTF-8 válido e não pôde ser lido.');
  }
}

export async function readSourceFile(file: File, selectedSheet?: string): Promise<ParsedSpreadsheet> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  return extension === 'txt' || extension === 'pdf' ? readTextSource(file) : readSpreadsheet(file, selectedSheet);
}

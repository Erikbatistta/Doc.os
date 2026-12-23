import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { ParsedSpreadsheet, ReaderError, SpreadsheetColumn, SpreadsheetColumnConflict, SpreadsheetSheet, ValueProfile } from '../types';
import { inferValueProfile, normalizeSemanticText, resolveSemanticConcept } from '../catalog/semanticDictionary';

function nonEmpty(value: unknown): boolean { return String(value ?? '').trim().length > 0; }
function uniqueHeader(value: unknown, index: number, seen: Map<string, number>): { header: string; sourceHeader: string } {
  const sourceHeader = String(value ?? '').trim() || `Coluna ${index + 1}`;
  const normalized = normalizeSemanticText(sourceHeader);
  const duplicate = seen.get(normalized) ?? 0;
  seen.set(normalized, duplicate + 1);
  return { header: duplicate ? `${sourceHeader} [${index + 1}]` : sourceHeader, sourceHeader };
}

function detectHeaderRow(rows: unknown[][]): number {
  const limit = Math.min(rows.length, 30);
  let bestIndex = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < limit; index += 1) {
    const cells = rows[index] ?? [];
    const values = cells.map((value) => String(value ?? '').trim()).filter(Boolean);
    if (values.length === 0) continue;
    const uniqueRatio = new Set(values.map(normalizeSemanticText)).size / values.length;
    const textRatio = values.filter((value) => Number.isNaN(Number(value))).length / values.length;
    const populatedBelow = rows.slice(index + 1, index + 5).filter((row) => row?.some(nonEmpty)).length;
    const width = Math.min(values.length, 8);
    const nextWidth = rows.slice(index + 1, index + 5).reduce((sum, row) => sum + (row?.slice(0, cells.length).filter(nonEmpty).length ?? 0), 0) / Math.max(1, Math.min(4, rows.length - index - 1) * Math.max(1, cells.length));
    const score = width * 3 + uniqueRatio * 18 + textRatio * 12 + populatedBelow * 2 + nextWidth * 15;
    if (score > bestScore) { bestScore = score; bestIndex = index; }
  }
  return bestIndex;
}

function inferColumnProfile(values: unknown[]): { profile: ValueProfile; confidence: number; nonEmptyCount: number } {
  const profiles = values.map(inferValueProfile).filter((profile) => profile !== 'empty');
  if (profiles.length === 0) return { profile: 'empty', confidence: 1, nonEmptyCount: 0 };
  const counts = new Map<ValueProfile, number>();
  for (const profile of profiles) counts.set(profile, (counts.get(profile) ?? 0) + 1);
  const ordered = [...counts].sort((a, b) => b[1] - a[1]);
  const confidence = ordered[0][1] / profiles.length;
  return { profile: confidence < 0.65 ? 'mixed' : ordered[0][0], confidence, nonEmptyCount: profiles.length };
}

function buildSheet(name: string, matrix: unknown[][]): SpreadsheetSheet {
  const headerRowIndex = detectHeaderRow(matrix);
  const headerValues = matrix[headerRowIndex] ?? [];
  const seen = new Map<string, number>();
  const headers = headerValues.map((value, index) => uniqueHeader(value, index, seen));
  const columns: SpreadsheetColumn[] = headers.map(({ header, sourceHeader }, index) => {
    const inferred = inferColumnProfile(matrix.slice(headerRowIndex + 1).map((row) => row[index]));
    return { id: `${name}::${index}`, header, sourceHeader, index, profile: inferred.profile, profileConfidence: inferred.confidence, nonEmptyCount: inferred.nonEmptyCount };
  });
  const dataRows = matrix.slice(headerRowIndex + 1).filter((row) => row.some(nonEmpty));
  const rows = dataRows.map((row) => Object.fromEntries(columns.map((column) => [column.header, row[column.index] ?? ''])));
  return { name, headerRowIndex, headers: columns.map((column) => column.header), columns, rows, sampleRows: rows.slice(0, 5), totalRows: rows.length };
}

function findColumnConflicts(sheets: readonly SpreadsheetSheet[]): SpreadsheetColumnConflict[] {
  const groups = new Map<string, Array<{ sheetName: string; columnId: string; header: string; profile: ValueProfile }>>();
  for (const sheet of sheets) for (const column of sheet.columns) {
    const concept = resolveSemanticConcept(column.sourceHeader);
    const key = concept ? `concept:${concept.key}` : normalizeSemanticText(column.sourceHeader);
    if (!key) continue;
    const current = groups.get(key) ?? [];
    current.push({ sheetName: sheet.name, columnId: column.id, header: column.sourceHeader, profile: column.profile });
    groups.set(key, current);
  }
  return [...groups].filter(([, columns]) => columns.length > 1).map(([normalizedHeader, columns]) => {
    const profiles = new Set(columns.map((column) => column.profile).filter((profile) => profile !== 'text' && profile !== 'mixed' && profile !== 'empty'));
    return { normalizedHeader, columns, conflict: profiles.size > 1 };
  });
}

export async function readSpreadsheet(file: File, selectedSheet?: string): Promise<ParsedSpreadsheet> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!extension || !['xlsx', 'xls', 'ods', 'csv'].includes(extension)) throw new ReaderError('UNSUPPORTED_FILE', 'Formato não suportado. Selecione .xlsx, .xls, .ods ou .csv.');
  if (file.size === 0) throw new ReaderError('EMPTY_FILE', 'O arquivo selecionado está vazio.');
  let workbook: XLSX.WorkBook;
  try {
    const buffer = await file.arrayBuffer();
    if (extension === 'csv') {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      const parsed = Papa.parse<string[]>(text, { skipEmptyLines: false });
      if (parsed.errors.some((error) => error.type === 'Quotes')) throw new Error(parsed.errors[0].message);
      workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(parsed.data), 'Dados');
    } else workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  } catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError('CORRUPTED_FILE', 'Não foi possível ler a planilha. O arquivo pode estar corrompido ou em uma codificação inválida.');
  }
  if (!workbook.SheetNames.length) throw new ReaderError('EMPTY_DATA', 'O arquivo não contém abas de dados.');
  const sheets = workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    if (!sheet) throw new ReaderError('CORRUPTED_FILE', `Não foi possível acessar a aba “${name}”.`);
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false, blankrows: true });
    if (!matrix.some((row) => row.some(nonEmpty))) return buildSheet(name, []);
    return buildSheet(name, matrix);
  });
  const activeName = selectedSheet && sheets.some((sheet) => sheet.name === selectedSheet)
    ? selectedSheet : (sheets.find((sheet) => sheet.headers.length)?.name ?? sheets[0].name);
  const active = sheets.find((sheet) => sheet.name === activeName) ?? sheets[0];
  if (!active || !sheets.some((sheet) => sheet.headers.length > 0)) throw new ReaderError('EMPTY_DATA', 'Nenhuma aba contém cabeçalhos identificáveis.');
  return {
    fileName: file.name, sheetNames: sheets.map((sheet) => sheet.name), selectedSheet: active.name,
    headers: active.headers, totalRows: active.totalRows, rows: active.rows, sampleRows: active.sampleRows,
    sheets, duplicateColumns: findColumnConflicts(sheets),
  };
}

export function spreadsheetFromMatrix(fileName: string, matrix: unknown[][], sheetName = 'Dados'): ParsedSpreadsheet {
  if (!matrix.some((row) => row.some(nonEmpty))) throw new ReaderError('EMPTY_DATA', 'Nenhum dado tabular foi encontrado na origem.');
  const sheets = [buildSheet(sheetName, matrix)];
  const active = sheets[0]!;
  if (!active.headers.length || !active.rows.length) throw new ReaderError('EMPTY_DATA', 'A origem não contém cabeçalhos e valores identificáveis.');
  return { fileName, sheetNames: [sheetName], selectedSheet: sheetName, headers: active.headers, totalRows: active.totalRows, rows: active.rows, sampleRows: active.sampleRows, sheets, duplicateColumns: [] };
}

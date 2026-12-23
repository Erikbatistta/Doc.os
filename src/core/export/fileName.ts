import { normalizeText } from '../mapper/fieldMapper';

export function suggestOutputName(templateName: string, row: Readonly<Record<string, unknown>>, headers: readonly string[], rowNumber: number, pattern = '{template}_{column}'): string {
  const candidates = new Set(['id', 'codigo', 'code', 'identificador']);
  const idHeader = headers.find((header) => candidates.has(normalizeText(header)) && String(row[header] ?? '').trim());
  const identifier = idHeader ? String(row[idHeader]).trim() : `linha_${rowNumber}`;
  const template = templateName.replace(/\.(docx|txt|rtf)$/i, '').trim();
  const base = pattern.replace(/\{template\}/g, template).replace(/\{column\}/g, identifier).replace(/\{row\}/g, String(rowNumber));
  const safe = base.normalize('NFKC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 140);
  return `${safe || `documento_linha_${rowNumber}`}.docx`;
}

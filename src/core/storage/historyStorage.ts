import { HistoryEntry } from '../types';

const STORAGE_KEY = 'docos.executionHistory.v1';
const VALID_FORMATS = new Set<HistoryEntry['formatExported']>(['Pendente', 'DOCX', 'PDF', 'TXT', 'RTF', 'ZIP', 'DOCX, PDF', 'DOCX, TXT', 'PDF, TXT', 'DOCX, PDF, TXT']);

function isEntry(value: unknown): value is HistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<HistoryEntry>;
  return typeof entry.id === 'string' && typeof entry.executedAt === 'string'
    && typeof entry.spreadsheetName === 'string' && typeof entry.templateName === 'string'
    && typeof entry.totalFilled === 'number' && typeof entry.totalPending === 'number'
    && typeof entry.formatExported === 'string' && VALID_FORMATS.has(entry.formatExported as HistoryEntry['formatExported']);
}
function readAll(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isEntry) : [];
  } catch { return []; }
}
function writeAll(entries: HistoryEntry[]): void { localStorage.setItem(STORAGE_KEY, JSON.stringify(entries)); }

export const historyStorage = {
  list(): HistoryEntry[] { return readAll().sort((a, b) => b.executedAt.localeCompare(a.executedAt)); },
  record(entry: Omit<HistoryEntry, 'id' | 'executedAt'>): HistoryEntry {
    const item: HistoryEntry = { ...entry, id: globalThis.crypto?.randomUUID?.() ?? `run-${Date.now()}`, executedAt: new Date().toISOString() };
    writeAll([item, ...readAll()].slice(0, 250));
    return item;
  },
  updateFormat(id: string, format: 'DOCX' | 'PDF' | 'TXT' | 'RTF' | 'ZIP'): void {
    const entries = readAll();
    const entry = entries.find((item) => item.id === id);
    if (!entry) return;
    const formats = new Set(entry.formatExported === 'Pendente' ? [] : entry.formatExported.split(', '));
    formats.add(format);
    const order = ['DOCX', 'PDF', 'TXT', 'RTF', 'ZIP'];
    const next = order.filter((value) => formats.has(value)).join(', ');
    entry.formatExported = (next as HistoryEntry['formatExported']) || 'Pendente';
    writeAll(entries);
  },
  clear(): void { writeAll([]); },
};

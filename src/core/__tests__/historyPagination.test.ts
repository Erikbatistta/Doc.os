import { describe, expect, it } from 'vitest';
import { historyArtifactAvailability, paginateHistoryEntries, historyRecordStatus } from '../engine/historyPagination';
import type { StoredHistoryArtifact } from '../storage/localArchiveStorage';
import type { HistoryEntry } from '../types';

function makeEntries(count: number): HistoryEntry[] {
  return Array.from({ length: count }, (_, index) => ({ id: `history-${index}`, executedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(), spreadsheetName: `origem-${index}.csv`, templateName: `modelo-${index}.docx`, totalFilled: index, totalPending: 0, formatExported: 'DOCX' }));
}

describe('paginação e apresentação do Histórico', () => {
  it.each([0, 1, 10, 11, 20, 21, 35])('apresenta até dez registros para o total %i', (count) => {
    const result = paginateHistoryEntries(makeEntries(count), 1);
    expect(result.items).toHaveLength(Math.min(count, 10));
    expect(result.totalPages).toBe(Math.max(1, Math.ceil(count / 10)));
    expect([result.first, result.last]).toEqual(count ? [1, Math.min(10, count)] : [0, 0]);
  });

  it('ordena do mais recente ao mais antigo e limita a página solicitada', () => {
    const result = paginateHistoryEntries(makeEntries(21), 99);
    expect(result.page).toBe(3);
    expect(result.items.map((item) => item.id)).toEqual(['history-0']);
    expect(paginateHistoryEntries(makeEntries(21), 2).items[0]?.id).toBe('history-10');
  });

  it('ajusta a última página depois de exclusões e retorna à página inicial ao limpar', () => {
    expect(paginateHistoryEntries(makeEntries(20), 3).page).toBe(2);
    const afterClear = paginateHistoryEntries([], 1);
    expect([afterClear.page, afterClear.totalPages, afterClear.first, afterClear.last]).toEqual([1, 1, 0, 0]);
  });

  it('deriva o estado visível apenas dos metadados gravados', () => {
    expect(historyRecordStatus({ formatExported: 'Pendente', totalPending: 0 })).toContain('exportação não registrada');
    expect(historyRecordStatus({ formatExported: 'DOCX', totalPending: 2 })).toContain('pendentes registrados');
  });

  it('distinguishes locally stored files from metadata-only history entries', () => {
    const makeArtifact = (kind: StoredHistoryArtifact['kind']): StoredHistoryArtifact => ({ id: kind, historyId: 'history-1', kind, fileName: 'saida.docx', mimeType: 'application/octet-stream', size: 8, createdAt: '2026-01-01T00:00:00.000Z', blob: new Blob(['document']) });
    expect(historyArtifactAvailability([])).toEqual({ hasSavedFile: false, hasDocument: false, hasAudit: false });
    expect(historyArtifactAvailability([makeArtifact('document')])).toEqual({ hasSavedFile: true, hasDocument: true, hasAudit: false });
    expect(historyArtifactAvailability([makeArtifact('batch_zip')])).toEqual({ hasSavedFile: true, hasDocument: false, hasAudit: false });
  });
});

import type { HistoryEntry } from '../types';
import type { StoredHistoryArtifact } from '../storage/localArchiveStorage';

export interface HistoryPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  first: number;
  last: number;
}

export function paginateHistoryEntries<T extends Pick<HistoryEntry, 'executedAt'>>(
  entries: readonly T[], requestedPage: number, pageSize = 10,
): HistoryPage<T> {
  const ordered = [...entries].sort((left, right) => right.executedAt.localeCompare(left.executedAt));
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const totalPages = Math.max(1, Math.ceil(ordered.length / safePageSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(requestedPage) || 1));
  const offset = (page - 1) * safePageSize;
  return {
    items: ordered.slice(offset, offset + safePageSize), page, pageSize: safePageSize,
    total: ordered.length, totalPages,
    first: ordered.length ? offset + 1 : 0,
    last: Math.min(offset + safePageSize, ordered.length),
  };
}

export function historyRecordStatus(entry: Pick<HistoryEntry, 'formatExported' | 'totalPending'>): string {
  if (entry.formatExported === 'Pendente') return 'Processado · exportação não registrada';
  return entry.totalPending > 0 ? 'Exportado · há campos pendentes registrados' : 'Exportado · sem pendências registradas';
}

export function historyArtifactAvailability(artifacts: readonly StoredHistoryArtifact[]) {
  return {
    hasSavedFile: artifacts.length > 0,
    hasDocument: artifacts.some((artifact) => artifact.kind === 'document'),
    hasAudit: artifacts.some((artifact) => !!artifact.auditReportText || artifact.kind === 'audit_report'),
  };
}

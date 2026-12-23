export interface DocOsSettings {
  autoApprovalThreshold: number;
  fileNamePattern: string;
  includeAuditInBatchZip: boolean;
}
const KEY = 'docos.settings.v1';
export const DEFAULT_SETTINGS: DocOsSettings = { autoApprovalThreshold: 80, fileNamePattern: '{column}_{template}', includeAuditInBatchZip: true };
function valid(value: unknown): value is Partial<DocOsSettings> {
  return !!value && typeof value === 'object';
}
export const settingsStorage = {
  get(): DocOsSettings {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      if (!valid(raw)) return { ...DEFAULT_SETTINGS };
      const threshold = Number(raw.autoApprovalThreshold);
      const storedPattern = typeof raw.fileNamePattern === 'string' && raw.fileNamePattern.trim() ? raw.fileNamePattern : DEFAULT_SETTINGS.fileNamePattern;
      const fileNamePattern = storedPattern === '{template}_{column}' ? DEFAULT_SETTINGS.fileNamePattern : storedPattern;
      return { autoApprovalThreshold: Number.isFinite(threshold) ? Math.min(95, Math.max(70, Math.round(threshold))) : 80, fileNamePattern, includeAuditInBatchZip: typeof raw.includeAuditInBatchZip === 'boolean' ? raw.includeAuditInBatchZip : true };
    } catch { return { ...DEFAULT_SETTINGS }; }
  },
  save(settings: DocOsSettings): void {
    const normalized: DocOsSettings = { autoApprovalThreshold: Math.min(95, Math.max(70, Math.round(settings.autoApprovalThreshold))), fileNamePattern: settings.fileNamePattern.trim() || DEFAULT_SETTINGS.fileNamePattern, includeAuditInBatchZip: settings.includeAuditInBatchZip };
    localStorage.setItem(KEY, JSON.stringify(normalized));
  },
  clear(): void { localStorage.removeItem(KEY); },
};

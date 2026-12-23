import { AuditReport, InterpretationMapping } from '../types';

export interface IndividualExportGate {
  canExport: boolean;
  requiresAcknowledgement: boolean;
  reasons: string[];
}

function pendingNonProtectedFields(report: AuditReport, mappings: readonly InterpretationMapping[]): number {
  return report.emptyDocumentFields.filter((field) => {
    if (field.protectedFixed !== undefined) return !field.protectedFixed;
    const anchor = field.anchorId ? mappings.find((item) => item.anchor.id === field.anchorId)?.anchor : undefined;
    if (anchor) return !anchor.protectedFixed;

    // Older reports have no anchor identity. Exempt only tags that unambiguously
    // belong to protected anchors; a same-label editable anchor remains a review item.
    const matching = mappings.filter((item) => (item.anchor.sourceText || `[${item.anchor.label}]`) === field.tag);
    return matching.length === 0 || matching.some((item) => !item.anchor.protectedFixed);
  }).length;
}

function hasUnresolvedConflict(report: AuditReport, mappings: readonly InterpretationMapping[]): boolean {
  return (report.interpretation?.conflicts ?? []).some((conflict) => {
    const mapping = mappings.find((item) => item.anchor.id === conflict.anchorId);
    return !mapping || mapping.status !== 'manual_confirmed' || !mapping.selected;
  });
}

export function evaluateIndividualExport(input: {
  report: AuditReport;
  mappings: readonly InterpretationMapping[];
  hasPreview: boolean;
  previewReady: boolean;
  outputName: string;
  acknowledged: boolean;
}): IndividualExportGate {
  const reasons: string[] = [];
  if (!input.report.valid || input.report.errors.length > 0 || input.report.warnings.some((warning) => warning.severity === 'error')) {
    reasons.push('A auditoria registrou erro de processamento ou integridade. Revise os erros antes de exportar.');
  }
  if (!input.hasPreview) {
    reasons.push('O documento preenchido ainda nao esta disponivel. Gere o documento novamente antes de exportar.');
  }
  if (!input.outputName.trim()) reasons.push('Informe um nome válido para o arquivo de saída.');

  const unresolvedConflict = hasUnresolvedConflict(input.report, input.mappings);
  const protectedOnlyAmbiguity = (warningCode: string, message: string) => warningCode === 'AMBIGUOUS_MATCH'
    && input.mappings.some((mapping) => mapping.anchor.protectedFixed
      && message.includes(`“${mapping.anchor.label}”`)
      && input.mappings.filter((candidate) => candidate.anchor.label === mapping.anchor.label).every((candidate) => candidate.anchor.protectedFixed));
  const requiresAcknowledgement = pendingNonProtectedFields(input.report, input.mappings) > 0
    || unresolvedConflict
    || input.report.warnings.some((warning) => warning.severity === 'warning'
      && warning.code !== 'PROTECTED_FIELD_AUTHORIZED'
      && warning.code !== 'CONFLICTING_SOURCE_VALUES'
      && !protectedOnlyAmbiguity(warning.code, warning.message));

  if (requiresAcknowledgement && !input.acknowledged) {
    reasons.push('Revise as pendências e marque a confirmação consciente da auditoria para liberar a exportação.');
  }

  return { canExport: reasons.length === 0, requiresAcknowledgement, reasons };
}

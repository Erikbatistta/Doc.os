import { describe, expect, it } from 'vitest';
import { evaluateIndividualExport } from '../export/individualExportPolicy';
import { AuditReport, InterpretationMapping } from '../types';

function report(overrides: Partial<AuditReport> = {}): AuditReport {
  return {
    valid: true,
    checkedAt: '2026-12-23T12:00:00.000Z',
    filledFields: [],
    unusedSourceFields: [],
    emptyDocumentFields: [],
    warnings: [],
    errors: [],
    interpretation: { foundData: [], unlocated: [], ambiguous: [], conflicts: [], unusedColumns: [] },
    ...overrides,
  };
}

function mapping(overrides: Partial<InterpretationMapping> = {}): InterpretationMapping {
  return {
    anchor: {
      id: 'anchor-1', label: 'CPF', sourceText: '[CPF]', kind: 'bracket', section: 'service_provider',
      xmlPart: 'word/document.xml', paragraphIndex: 0, start: 0, end: 5, insertion: false, protectedFixed: false,
    },
    semanticKey: 'cpf', status: 'not_found', score: 0, selected: null, candidates: [], rejectedCandidates: [], decisionReason: 'Sem dado.',
    ...overrides,
  };
}

function evaluate(overrides: Partial<Parameters<typeof evaluateIndividualExport>[0]> = {}) {
  return evaluateIndividualExport({
    report: report(), mappings: [], hasPreview: true, previewReady: true, outputName: 'Contrato.docx', acknowledged: false,
    ...overrides,
  });
}

describe('política de exportação individual', () => {
  it('libera exportação sem pendências', () => {
    expect(evaluate().canExport).toBe(true);
  });

  it('não exige confirmação por campo protegido intencionalmente vazio', () => {
    const protectedMapping = mapping({ anchor: { ...mapping().anchor, protectedFixed: true, protectionReason: 'contracting_party' } });
    const result = evaluate({ report: report({
      emptyDocumentFields: [{ tag: '[CPF]', sourceColumn: null, reason: 'unmapped', occurrences: 1, anchorId: 'anchor-1', protectedFixed: true }],
      warnings: [{ code: 'AMBIGUOUS_MATCH', message: 'A âncora “CPF” tem correspondência incerta.', severity: 'warning' }],
    }), mappings: [protectedMapping] });
    expect(result.requiresAcknowledgement).toBe(false);
    expect(result.canExport).toBe(true);
  });

  it('não oculta pendência editável com o mesmo rótulo de uma âncora protegida', () => {
    const protectedMapping = mapping({ anchor: { ...mapping().anchor, id: 'protected-cpf', protectedFixed: true } });
    const editableMapping = mapping({ anchor: { ...mapping().anchor, id: 'editable-cpf', protectedFixed: false } });
    const audit = report({ emptyDocumentFields: [
      { tag: '[CPF]', sourceColumn: null, reason: 'unmapped', occurrences: 1, anchorId: 'protected-cpf', protectedFixed: true },
      { tag: '[CPF]', sourceColumn: null, reason: 'unmapped', occurrences: 1, anchorId: 'editable-cpf', protectedFixed: false },
    ] });
    expect(evaluate({ report: audit, mappings: [protectedMapping, editableMapping] }).requiresAcknowledgement).toBe(true);
  });

  it('não bloqueia nem pede confirmação só por dados da origem não utilizados', () => {
    expect(evaluate({ report: report({ unusedSourceFields: [{ column: 'Observação', value: 'valor real' }] }) }).canExport).toBe(true);
  });

  it('mantém confirmação consciente para campo não protegido vazio ou ambíguo', () => {
    const unresolved = mapping({ status: 'needs_confirmation' });
    const audit = report({
      emptyDocumentFields: [{ tag: '[CPF]', sourceColumn: null, reason: 'unmapped', occurrences: 1 }],
      warnings: [{ code: 'AMBIGUOUS_MATCH', message: 'Há mais de uma origem possível.', severity: 'warning' }],
    });
    const blocked = evaluate({ report: audit, mappings: [unresolved] });
    expect(blocked.canExport).toBe(false);
    expect(blocked.requiresAcknowledgement).toBe(true);
    expect(evaluate({ report: audit, mappings: [unresolved], acknowledged: true }).canExport).toBe(true);
  });

  it('considera resolvido um conflito confirmado manualmente', () => {
    const confirmed = mapping({ status: 'manual_confirmed', selected: { sheetName: 'Dados', columnId: 'cpf-a', column: 'CPF confirmado', columnKey: 'CPF confirmado', score: 88, evidences: [], rejectedReasons: [] } });
    const audit = report({
      warnings: [{ code: 'CONFLICTING_SOURCE_VALUES', message: 'Havia valores divergentes.', severity: 'warning' }],
      interpretation: { foundData: [], unlocated: [], ambiguous: [], conflicts: [{ anchorId: 'anchor-1', label: 'CPF', values: [{ sheetName: 'Dados', column: 'CPF A', value: '111', score: 88 }, { sheetName: 'Dados', column: 'CPF B', value: '222', score: 82 }] }], unusedColumns: [] },
    });
    expect(evaluate({ report: audit, mappings: [confirmed] }).canExport).toBe(true);
  });

  it('exige confirmação para conflito ainda não resolvido', () => {
    const unresolved = mapping({ status: 'auto_approved' });
    const audit = report({
      warnings: [{ code: 'CONFLICTING_SOURCE_VALUES', message: 'Há valores divergentes.', severity: 'warning' }],
      interpretation: { foundData: [], unlocated: [], ambiguous: [], conflicts: [{ anchorId: 'anchor-1', label: 'CPF', values: [{ sheetName: 'Dados', column: 'CPF A', value: '111', score: 88 }, { sheetName: 'Dados', column: 'CPF B', value: '222', score: 82 }] }], unusedColumns: [] },
    });
    expect(evaluate({ report: audit, mappings: [unresolved] }).canExport).toBe(false);
  });

  it('continua bloqueando erro real de geração mesmo após confirmação', () => {
    const invalid = report({ valid: false, errors: [{ code: 'PROCESSING_ERROR', message: 'Falha ao gerar DOCX.', severity: 'error' }] });
    const result = evaluate({ report: invalid, acknowledged: true });
    expect(result.canExport).toBe(false);
    expect(result.reasons.some((reason) => reason.includes('erro de processamento'))).toBe(true);
  });

  it('allows DOCX export before visual preview readiness, but requires generated output', () => {
    expect(evaluate({ previewReady: false }).canExport).toBe(true);
    const blocked = evaluate({ hasPreview: false });
    expect(blocked.canExport).toBe(false);
    expect(blocked.reasons.join(' ')).toContain('documento preenchido ainda n');
  });
});

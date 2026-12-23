import { AuditIssue, AuditReport, FieldMapping, InterpretationMapping, ParsedDocumentField, SavedMapping, SpreadsheetSheet, StructuredDocument } from '../types';
import { FillResult } from '../engine/docxFiller';
import { hasMappingMismatch } from '../mapper/fieldMapper';
import { findValueConflicts } from '../mapper/fieldMapper';
import { normalizeSemanticText } from '../catalog/semanticDictionary';

export interface AuditInput {
  fillResult: FillResult | null;
  mappings: readonly FieldMapping[];
  row: Readonly<Record<string, unknown>>;
  headers: readonly string[];
  docTags: readonly ParsedDocumentField[];
  savedMapping?: SavedMapping | null;
  processingError?: string;
}

function valueOf(value: unknown): string { return value === null || value === undefined ? '' : String(value); }

export function createAuditReport(input: AuditInput): AuditReport {
  const warnings: AuditIssue[] = [];
  const errors: AuditIssue[] = [];
  const filledFields: AuditReport['filledFields'] = [];
  const emptyDocumentFields: AuditReport['emptyDocumentFields'] = [];
  const usedColumns = new Set<string>();

  if (input.fillResult) for (const mapping of input.mappings) {
    const value = mapping.sourceColumn ? valueOf(input.row[mapping.sourceColumn]) : '';
    const blank = value.length === 0;
    if (!mapping.sourceColumn) {
      emptyDocumentFields.push({ tag: mapping.marker, sourceColumn: null, reason: 'unmapped', occurrences: mapping.occurrences });
    } else {
      usedColumns.add(mapping.sourceColumn);
      if (blank) emptyDocumentFields.push({ tag: mapping.marker, sourceColumn: mapping.sourceColumn, reason: 'empty_cell', occurrences: mapping.occurrences });
      else filledFields.push({ tag: mapping.marker, sourceColumn: mapping.sourceColumn, value, occurrences: mapping.occurrences });
      if (value.length > 0 && blank) warnings.push({ code: 'WHITESPACE_VALUE', severity: 'warning', message: `O campo ${mapping.marker} recebe apenas espaços em branco da coluna “${mapping.sourceColumn}”.` });
    }
    if (input.fillResult) {
      const listedFilled = input.fillResult.metadata.filledTags.includes(mapping.marker);
      const listedEmpty = input.fillResult.metadata.emptyTags.includes(mapping.marker);
      const expectedFilled = !!mapping.sourceColumn && !blank;
      if ((expectedFilled && !listedFilled) || (!expectedFilled && !listedEmpty)) {
        errors.push({ code: 'FILL_AUDIT_DIVERGENCE', severity: 'error', message: `O resultado do motor não corresponde ao vínculo auditado para ${mapping.marker}.` });
      }
    }
  }

  const unusedSourceFields = input.fillResult ? input.headers.filter((column) => !usedColumns.has(column))
    .map((column) => ({ column, value: valueOf(input.row[column]) }))
    .filter((item) => item.value.length > 0) : [];
  for (const column of input.headers) {
    const value = valueOf(input.row[column]);
    if (value.length > 0 && value.trim().length === 0) warnings.push({ code: 'WHITESPACE_SOURCE_VALUE', severity: 'warning', message: `A coluna “${column}” contém apenas espaços em branco.` });
  }

  const byTarget = new Map<string, Set<string | null>>();
  for (const mapping of input.mappings) {
    const columns = byTarget.get(mapping.targetField) ?? new Set<string | null>();
    columns.add(mapping.sourceColumn);
    byTarget.set(mapping.targetField, columns);
  }
  for (const [target, columns] of byTarget) {
    if (columns.size > 1) warnings.push({ code: 'DUPLICATE_TAG_BEHAVIOR', severity: 'warning', message: `O campo “${target}” aparece com vínculos diferentes (${[...columns].map((column) => column ?? 'sem vínculo').join(', ')}).` });
  }
  if (input.savedMapping && hasMappingMismatch(input.savedMapping, input.headers, input.docTags, input.mappings)) {
    warnings.push({ code: 'SAVED_MAPPING_DIVERGENCE', severity: 'warning', message: `O mapeamento salvo “${input.savedMapping.name}” diverge da estrutura atual da planilha ou do documento.` });
  }
  if (input.processingError) errors.push({ code: 'PROCESSING_ERROR', severity: 'error', message: input.processingError });
  if (!input.fillResult && !input.processingError) errors.push({ code: 'MISSING_FILL_RESULT', severity: 'error', message: 'O processamento não retornou um documento preenchido para auditar.' });
  if (input.fillResult) {
    for (const field of input.docTags) {
      const mapped = input.mappings.find((mapping) => mapping.marker === field.marker);
      if (!mapped) emptyDocumentFields.push({ tag: field.marker, sourceColumn: null, reason: 'unmapped', occurrences: field.occurrences });
      else if (!mapped.sourceColumn && !emptyDocumentFields.some((entry) => entry.tag === field.marker)) emptyDocumentFields.push({ tag: field.marker, sourceColumn: null, reason: 'unmapped', occurrences: field.occurrences });
    }
  }
  return { valid: errors.length === 0, checkedAt: new Date().toISOString(), filledFields, unusedSourceFields, emptyDocumentFields, warnings, errors };
}

export function createInterpretationAudit(input: {
  fillResult: FillResult | null;
  mappings: readonly InterpretationMapping[];
  sheets: readonly SpreadsheetSheet[];
  selectedRows: Readonly<Record<string, number>>;
  document: StructuredDocument;
  processingError?: string;
}): AuditReport {
  const issues: AuditIssue[] = [];
  const errors: AuditIssue[] = [];
  const foundData: NonNullable<AuditReport['interpretation']>['foundData'] = [];
  const unlocated: NonNullable<AuditReport['interpretation']>['unlocated'] = [];
  const ambiguous: NonNullable<AuditReport['interpretation']>['ambiguous'] = [];
  const conflicts: NonNullable<AuditReport['interpretation']>['conflicts'] = [];
  const used = new Set<string>();
  const filledFields: AuditReport['filledFields'] = [];
  const emptyDocumentFields: AuditReport['emptyDocumentFields'] = [];

  for (const mapping of input.mappings) {
    const competing = findValueConflicts(mapping, input.sheets, input.selectedRows);
    if (competing.length > 1) {
      const conflictValues = competing.map((candidate) => ({
        sheetName: candidate.sheetName, column: candidate.column,
        value: String(input.sheets.find((sheet) => sheet.name === candidate.sheetName)?.rows[input.selectedRows[candidate.sheetName] ?? 0]?.[candidate.columnKey] ?? ''),
        score: candidate.score,
      }));
      conflicts.push({ anchorId: mapping.anchor.id, label: mapping.anchor.label, values: conflictValues });
      issues.push({ code: 'CONFLICTING_SOURCE_VALUES', severity: 'warning', message: `Há valores divergentes para “${mapping.anchor.label}” em colunas candidatas.` });
    }
    const anchor = mapping.anchor;
    const candidate = mapping.selected;
    if (mapping.protectedAuthorized && mapping.status === 'manual_confirmed' && (candidate || mapping.sourceColumns?.length)) issues.push({ code: 'PROTECTED_FIELD_AUTHORIZED', severity: 'warning', message: `O campo protegido "${anchor.label}" foi autorizado e alterado manualmente pelo usuário.` });
    if (mapping.status === 'needs_confirmation') {
      ambiguous.push({ anchorId: anchor.id, label: anchor.label, candidates: mapping.candidates.filter((item) => item.score >= 40) });
      unlocated.push({ anchorId: anchor.id, label: anchor.label, reason: 'unconfirmed' });
      emptyDocumentFields.push({ tag: anchor.sourceText || `[${anchor.label}]`, sourceColumn: null, reason: 'unmapped', occurrences: 1, anchorId: anchor.id, protectedFixed: anchor.protectedFixed });
      issues.push({ code: 'AMBIGUOUS_MATCH', severity: 'warning', message: `A âncora “${anchor.label}” tem mais de uma correspondência plausível ou confiança insuficiente.` });
      continue;
    }
    if (mapping.status === 'not_found' || (!candidate && !mapping.sourceColumns?.length)) {
      unlocated.push({ anchorId: anchor.id, label: anchor.label, reason: 'not_found' });
      emptyDocumentFields.push({ tag: anchor.sourceText || `[${anchor.label}]`, sourceColumn: null, reason: 'unmapped', occurrences: 1, anchorId: anchor.id, protectedFixed: anchor.protectedFixed });
      continue;
    }
    const parts = mapping.sourceColumns ?? (candidate ? [{ sheetName: candidate.sheetName, columnId: candidate.columnId, column: candidate.column, columnKey: candidate.columnKey }] : []);
    const values = parts.map((part) => {
      const sourceSheet = input.sheets.find((item) => item.name === part.sheetName);
      const raw = String(sourceSheet?.rows[input.selectedRows[part.sheetName] ?? 0]?.[part.columnKey] ?? '').trim();
      if (raw) used.add(part.columnId);
      return raw ? `${part.prefix ?? ''}${raw}` : '';
    });
    const nonEmptyValues = values.filter(Boolean);
    const value = nonEmptyValues.join(mapping.sourceColumns?.[1]?.separator ?? ', ');
    const columnName = parts.map((part) => part.column).join(' + ');
    if (mapping.semanticKey === 'dados_bancarios_pix' || anchor.semanticKey === 'dados_bancarios_pix') {
      const directHeader = normalizeSemanticText(candidate?.column ?? '');
      const directBundle = /dados bancarios|dados para pagamento|informacoes bancarias/u.test(directHeader);
      if (!directBundle) {
        const normalizedParts = parts.map((part) => normalizeSemanticText(part.column));
        const categories: Array<{ name: string; matcher: RegExp }> = [
          { name: 'Banco', matcher: /banco|instituicao financeira|instituicao bancaria/u },
          { name: 'Agência', matcher: /agencia|^ag$/u },
          { name: 'Conta', matcher: /conta|numero da conta|numero conta|^cc$/u },
          { name: 'Chave PIX', matcher: /pix|chave/u },
        ];
        const missing = categories.filter(({ matcher }) => {
          const index = normalizedParts.findIndex((header) => matcher.test(header));
          return index < 0 || !values[index];
        }).map(({ name }) => name);
        if (missing.length) issues.push({ code: 'BANKING_DATA_INCOMPLETE', severity: 'warning', message: `Dados bancários incompletos para “${anchor.label}”; não localizados ou vazios: ${missing.join(', ')}.` });
      }
    }
    const rowIndex = parts.length ? input.selectedRows[parts[0].sheetName] ?? 0 : 0;
    const score = candidate?.score ?? mapping.score;
    foundData.push({ anchorId: anchor.id, label: anchor.label, sheetName: parts.map((part) => part.sheetName).join(', '), column: columnName, rowIndex, value, score, evidences: [mapping.decisionReason, ...(candidate?.evidences ?? []), ...(mapping.protectedAuthorized ? ['Campo protegido editado após autorização explícita.'] : [])] });
    if (!value.length) emptyDocumentFields.push({ tag: anchor.sourceText || `[${anchor.label}]`, sourceColumn: columnName || null, reason: 'empty_cell', occurrences: 1, anchorId: anchor.id, protectedFixed: anchor.protectedFixed });
    else filledFields.push({ tag: anchor.sourceText || `[${anchor.label}]`, sourceColumn: columnName, value, occurrences: 1 });
    if (input.fillResult && !input.fillResult.metadata.anchorSources?.some((item) => item.anchorId === anchor.id && (item.sourceSheet === candidate?.sheetName || item.sourceColumn === columnName))) {
      errors.push({ code: 'ANCHOR_FILL_DIVERGENCE', severity: 'error', message: `A âncora ${anchor.label} foi aprovada, mas não consta no resultado do motor.` });
    }
  }
  const unusedColumns = input.sheets.flatMap((sheet) => {
    const row = sheet.rows[input.selectedRows[sheet.name] ?? 0];
    return sheet.columns.filter((column) => !used.has(column.id) && String(row?.[column.header] ?? '').trim())
      .map((column) => ({ sheetName: sheet.name, column: column.sourceHeader, value: String(row?.[column.header] ?? '') }));
  });
  if (input.processingError) errors.push({ code: 'PROCESSING_ERROR', severity: 'error', message: input.processingError });
  if (!input.fillResult && !input.processingError) errors.push({ code: 'MISSING_FILL_RESULT', severity: 'error', message: 'O processamento não retornou um DOCX preenchido para auditar.' });
  return {
    valid: errors.length === 0,
    checkedAt: new Date().toISOString(),
    filledFields,
    unusedSourceFields: unusedColumns.map((item) => ({ column: `${item.sheetName} · ${item.column}`, value: item.value })),
    emptyDocumentFields,
    warnings: issues,
    errors,
    interpretation: { foundData, unlocated, ambiguous, conflicts, unusedColumns },
  };
}

export function formatAuditReportText(report: AuditReport): string {
  const lines = [
    'DOC.OS — RELATÓRIO DE AUDITORIA',
    `Conferido em: ${new Date(report.checkedAt).toLocaleString('pt-BR')}`,
    `Resultado: ${report.valid ? 'sem erros de processamento' : 'com erros de processamento'}`,
    '',
    `PREENCHIDOS (${report.filledFields.length})`,
    ...report.filledFields.map((item) => `- ${item.tag} ← ${item.sourceColumn}: ${JSON.stringify(item.value)} (${item.occurrences} ocorrência(s))`),
    '',
    `DADOS DA PLANILHA NÃO UTILIZADOS (${report.unusedSourceFields.length})`,
    ...report.unusedSourceFields.map((item) => `- ${item.column}: ${JSON.stringify(item.value)}`),
    '',
    `CAMPOS DO DOCUMENTO VAZIOS (${report.emptyDocumentFields.length})`,
    ...report.emptyDocumentFields.map((item) => `- ${item.tag}: ${item.reason}${item.sourceColumn ? ` (${item.sourceColumn})` : ''} (${item.occurrences} ocorrência(s))`),
    '',
    `DADOS LOCALIZADOS (${report.interpretation?.foundData.length ?? 0})`,
    ...(report.interpretation?.foundData.map((item) => `- ${item.label}: ${item.sheetName} / ${item.column} / linha ${item.rowIndex + 1} = ${JSON.stringify(item.value)}; confiança ${item.score}/100; ${item.evidences.join(' ')}`) ?? []),
    '',
    `NÃO LOCALIZADOS (${report.interpretation?.unlocated.length ?? 0})`,
    ...(report.interpretation?.unlocated.map((item) => `- ${item.label}: ${item.reason}`) ?? []),
    '',
    `AMBIGUIDADES (${report.interpretation?.ambiguous.length ?? 0})`,
    ...(report.interpretation?.ambiguous.map((item) => `- ${item.label}: ${item.candidates.map((candidate) => `${candidate.sheetName}/${candidate.column} ${candidate.score}/100`).join('; ')}`) ?? []),
    '',
    `CONFLITOS (${report.interpretation?.conflicts.length ?? 0})`,
    ...(report.interpretation?.conflicts.map((item) => `- ${item.label}: ${item.values.map((candidate) => `${candidate.sheetName}/${candidate.column}=${JSON.stringify(candidate.value)} (${candidate.score}/100)`).join('; ')}`) ?? []),
    '',
    `ALERTAS (${report.warnings.length})`,
    ...report.warnings.map((item) => `- [${item.code}] ${item.message}`),
    '',
    `ERROS (${report.errors.length})`,
    ...report.errors.map((item) => `- [${item.code}] ${item.message}`),
    '',
    'Este relatório contém valores reais da linha processada. Armazene e compartilhe com cuidado.',
  ];
  return lines.join('\n');
}


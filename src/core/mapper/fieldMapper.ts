import { FieldMapping, ParsedDocumentField, SavedMapping } from '../types';
import { DocumentAnchor, InterpretationCandidate, InterpretationMapping, SpreadsheetSheet, ValueProfile } from '../types';
import { normalizeSemanticText, resolveSemanticConcept, semanticConcepts } from '../catalog/semanticDictionary';
import { serviceContractProfile } from '../profiles/serviceContractProfile';

export function normalizeText(value: string): string {
  return value.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function autoMapFields(
  docTags: readonly (ParsedDocumentField | string)[],
  sheetHeaders: readonly string[],
  savedMapping?: SavedMapping | null,
): FieldMapping[] {
  const headerByNormalized = new Map<string, string[]>();
  for (const header of sheetHeaders) {
    const key = normalizeText(header);
    headerByNormalized.set(key, [...(headerByNormalized.get(key) ?? []), header]);
  }
  const savedByTarget = new Map(savedMapping?.associations.map((association) => [association.targetField, association]) ?? []);
  return docTags.map((tag) => {
    const targetField = typeof tag === 'string' ? tag : tag.name;
    const marker = typeof tag === 'string' ? targetField : tag.marker;
    const occurrences = typeof tag === 'string' ? 1 : tag.occurrences;
    const saved = savedByTarget.get(targetField);
    if (savedMapping && saved) {
      if (saved.sourceColumn !== null && !sheetHeaders.includes(saved.sourceColumn)) {
        return { targetField, marker, occurrences, sourceColumn: null, status: 'incompatible', incompatibility: `A coluna salva “${saved.sourceColumn}” não existe na planilha atual.` };
      }
      if (!savedMapping.expectedTags.includes(targetField)) {
        return { targetField, marker, occurrences, sourceColumn: null, status: 'incompatible', incompatibility: 'Este campo não fazia parte do modelo salvo.' };
      }
      return { targetField, marker, occurrences, sourceColumn: saved.sourceColumn, status: 'saved' };
    }
    const matches = headerByNormalized.get(normalizeText(targetField)) ?? [];
    if (matches.length === 1) return { targetField, marker, occurrences, sourceColumn: matches[0], status: 'exact_rule' };
    if (matches.length > 1) return { targetField, marker, occurrences, sourceColumn: null, status: 'incompatible', incompatibility: 'Mais de uma coluna corresponde exatamente após normalização.' };
    return { targetField, marker, occurrences, sourceColumn: null, status: 'unmapped' };
  });
}

export function hasMappingMismatch(
  savedMapping: SavedMapping,
  sheetHeaders: readonly string[],
  docTags: readonly ParsedDocumentField[],
  mappings: readonly FieldMapping[],
): boolean {
  return savedMapping.expectedHeaders.length !== sheetHeaders.length
    || savedMapping.expectedHeaders.some((header) => !sheetHeaders.includes(header))
    || savedMapping.expectedTags.length !== docTags.length
    || savedMapping.expectedTags.some((tag) => !docTags.some((field) => field.name === tag))
    || mappings.some((mapping) => mapping.status === 'incompatible');
}

function aliasScore(anchorLabel: string, sourceHeader: string, semanticKey: string | null): number {
  const anchor = normalizeSemanticText(anchorLabel);
  const header = normalizeSemanticText(sourceHeader);
  if (anchor && anchor === header) return 50;
  if (!semanticKey) return 0;
  const concept = semanticConcepts.find((entry) => entry.key === semanticKey);
  if (!concept) return 0;
  return concept.aliases.some((alias) => {
    const normalized = normalizeSemanticText(alias);
    return header === normalized || header.startsWith(`${normalized} `) || header.endsWith(` ${normalized}`) || ` ${header} `.includes(` ${normalized} `);
  }) ? 48 : 0;
}

function expectedProfileFit(profile: ValueProfile, expected: readonly ValueProfile[]): { score: number; reason: string } {
  if (expected.includes(profile)) return { score: 25, reason: `Formato observado compatível: ${profile}.` };
  if (profile === 'empty') return { score: 0, reason: 'A coluna não tem amostra preenchida para validar o formato.' };
  if (profile === 'mixed') return { score: 5, reason: 'A coluna contém formatos mistos; compatibilidade fraca.' };
  if (expected.includes('text') && (profile === 'name' || profile === 'address')) return { score: 14, reason: `Texto observado compatível com ${profile}.` };
  if (expected.includes('currency') && profile === 'number') return { score: 15, reason: 'Valores numéricos observados podem representar moeda, mas precisam de confirmação.' };
  if (expected.includes('bank_account') && (profile === 'number' || profile === 'bank_branch')) return { score: 13, reason: 'Formato numérico plausível para dado bancário; precisa de confirmação.' };
  if (expected.includes('pix') && ['cpf', 'cnpj', 'email', 'phone'].includes(profile)) return { score: 22, reason: `Formato ${profile} pode ser uma chave PIX.` };
  return { score: -25, reason: `Formato observado ${profile} conflita com o campo esperado (${expected.join('/')}).` };
}

function sectionFit(anchor: DocumentAnchor, sourceHeader: string): { score: number; reason: string } {
  const header = normalizeSemanticText(sourceHeader);
  const sectionTerms: Partial<Record<DocumentAnchor['section'], string[]>> = {
    contracting_party: ['contratante', 'empresa', 'juridico', 'cnpj'],
    representative: ['representante', 'socio', 'responsavel'],
    service_provider: ['contratado', 'prestador', 'freelancer', 'profissional'],
    address_contacts: ['endereco', 'telefone', 'contato', 'email', 'cep'],
    bank_details: ['banco', 'agencia', 'conta', 'pix'],
    event_details: ['evento', 'local', 'data', 'turno'],
    payment_terms: ['pagamento', 'valor', 'remuneracao', 'cache'],
    signatures: ['assinatura', 'testemunha'],
  };
  const positives = sectionTerms[anchor.section] ?? [];
  const wrongParty = (anchor.section === 'contracting_party' && /contratad|prestador/.test(header))
    || (anchor.section === 'service_provider' && /contratante|empresa/.test(header))
    || (anchor.section === 'representative' && /contratad|prestador/.test(header));
  if (wrongParty) return { score: -35, reason: `Cabeçalho conflita com a parte identificada na seção ${anchor.section}.` };
  if (positives.some((term) => header.includes(normalizeSemanticText(term)))) return { score: 20, reason: `Cabeçalho compatível com a seção ${anchor.section}.` };
  const profileContext = serviceContractProfile.contextCompatibility(anchor.section, sourceHeader);
  if (profileContext === 'negative') return { score: -25, reason: 'O perfil de contrato identifica contexto de parte incompatível.' };
  return { score: 0, reason: 'O cabeçalho não confirma nem contradiz a seção do documento.' };
}

function scoreCandidate(anchor: DocumentAnchor, sheet: SpreadsheetSheet, columnIndex: number): InterpretationCandidate {
  const column = sheet.columns[columnIndex];
  const concept = resolveSemanticConcept(anchor.label);
  const key = concept?.key ?? null;
  const semantic = aliasScore(anchor.label, column.sourceHeader, key);
  const context = sectionFit(anchor, column.sourceHeader);
  const rawFormat = concept ? expectedProfileFit(column.profile, concept.expectedProfiles) : { score: 0, reason: 'O rótulo não corresponde a um conceito do catálogo semântico.' };
  const format = { score: Math.round(rawFormat.score * column.profileConfidence), reason: `${rawFormat.reason} Confiança do perfil da coluna: ${Math.round(column.profileConfidence * 100)}%.` };
  const exactLiteral = normalizeText(anchor.label) === normalizeText(column.sourceHeader);
  const baseScore = Math.max(0, Math.min(100, semantic + context.score + format.score + (exactLiteral ? 5 : 0)));
  const score = semantic >= 45 && format.score < 0 ? Math.max(50, baseScore) : baseScore;
  const evidences = [semantic ? `Equivalência de rótulo: +${semantic}.` : 'Sem equivalência de rótulo no dicionário.', context.reason, format.reason];
  if (exactLiteral) evidences.push('Rótulo idêntico ao cabeçalho: +5.');
  if (score > baseScore) evidences.push('Piso de 50 aplicado a um rótulo exato com incompatibilidade de formato; exige confirmação.');
  const rejectedReasons = [context.score < 0 ? context.reason : '', format.score < 0 ? format.reason : ''].filter(Boolean);
  return { sheetName: sheet.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, score, evidences, rejectedReasons };
}

export function interpretAnchors(anchors: readonly DocumentAnchor[], sheets: readonly SpreadsheetSheet[], options: { autoApprovalThreshold?: number } = {}): InterpretationMapping[] {
  const threshold = Math.min(95, Math.max(70, options.autoApprovalThreshold ?? 80));
  return anchors.map((anchor) => {
    const concept = resolveSemanticConcept(anchor.label);
    const all = sheets.flatMap((sheet) => sheet.columns.map((_, columnIndex) => scoreCandidate(anchor, sheet, columnIndex)))
      .sort((a, b) => b.score - a.score || a.sheetName.localeCompare(b.sheetName) || a.column.localeCompare(b.column));
    if (anchor.protectedFixed) return { anchor, semanticKey: null, status: 'not_found', score: 0, selected: null, candidates: all, rejectedCandidates: all, decisionReason: 'Campo protegido bloqueado. Autorize a edição e confirme uma origem manualmente.' };
    const compositeParts = detectCompositeParts(anchor.label, sheets);
    if (compositeParts.length >= 2 && !(all[0]?.score >= 80)) {
      const score = Math.min(79, 52 + compositeParts.length * 5);
      return { anchor, semanticKey: null, status: 'needs_confirmation', score, selected: null, candidates: all, rejectedCandidates: all.filter((item) => item.score < 50), sourceColumns: compositeParts.map((candidate, index) => ({ ...candidate, separator: index ? (normalizeText(anchor.label).includes('pagamento') ? ' · ' : ', ') : '' })), decisionReason: `Composição determinística proposta com ${compositeParts.length} colunas da mesma aba; confirme a ordem e os componentes.` };
    }
    const best = all[0];
    const second = all[1];
    const margin = best ? best.score - (second?.score ?? 0) : 0;
    const candidateCollision = !!best && !!second && best.score >= 50 && best.score === second.score;
    const normalizedAnchor = normalizeText(anchor.label);
    const datePart = normalizedAnchor === 'dia' || normalizedAnchor === 'mes';
    const dateCandidates = datePart ? all.filter((item) => sheets.find((sheet) => sheet.name === item.sheetName)?.columns.find((column) => column.id === item.columnId)?.profile === 'date') : [];
    const selectedBest = dateCandidates.length === 1 ? dateCandidates[0] : best;
    const finalScore = dateCandidates.length === 1 ? Math.max(82, selectedBest.score) : best?.score ?? 0;
    const status = !selectedBest || finalScore < 50 ? 'not_found' : finalScore >= threshold && (dateCandidates.length === 1 || margin >= 15) && !candidateCollision ? 'auto_approved' : 'needs_confirmation';
    const decisionReason = status === 'auto_approved'
      ? `Aprovado automaticamente: pontuação ${best.score}/100 e vantagem de ${margin} pontos sobre o segundo candidato.`
      : status === 'not_found' ? `Nenhum candidato atingiu o mínimo de 50 pontos${best ? `; maior pontuação ${best.score}/100` : ''}.`
        : candidateCollision ? `Empate em ${best?.score ?? 0}/100; confirmação obrigatória.`
          : `Pontuação ${best?.score ?? 0}/100 ou vantagem de ${margin} insuficiente para aprovação automática.`;
    const rejectedCandidates = all.filter((candidate) => candidate !== best || candidate.score < 50).map((candidate) => ({ ...candidate, rejectedReasons: candidate.rejectedReasons.length ? candidate.rejectedReasons : [candidate.score === second?.score ? 'Empate com outro candidato; confirmação necessária.' : 'Pontuação inferior ao candidato selecionado.'] }));
    const isDate = dateCandidates.length === 1 && selectedBest === dateCandidates[0];
    return { anchor, semanticKey: concept?.key ?? (isDate ? 'date' : null), status, score: finalScore, selected: status === 'auto_approved' ? selectedBest : null, transform: isDate ? (normalizedAnchor === 'dia' ? 'day' : 'month_name') : undefined, candidates: all, rejectedCandidates, decisionReason };
  });
}

function detectCompositeParts(label: string, sheets: readonly SpreadsheetSheet[]): NonNullable<InterpretationMapping['sourceColumns']> {
  const normalized = normalizeSemanticText(label);
  const address = /endereco|logradouro|bairro|cep/.test(normalized) && /,|completo|logradouro|cep/.test(normalized);
  const bank = /banco|agencia|conta|pix|pagamento/.test(normalized) && /inserir|dados|banco|agencia|conta|pix/.test(normalized);
  const kinds = address ? [
    ['logradouro', /^(logradouro|endereco|rua|avenida)( |$)/], ['numero', /^(numero|n)( |$)/], ['complemento', /^(complemento|apto|sala)( |$)/],
    ['bairro', /^bairro( |$)/], ['cidade/UF', /^(cidade|municipio|uf|estado)( |$)/], ['CEP', /^(cep|codigo postal)( |$)/],
  ] as const : bank ? [
    ['banco', /^(banco|instituicao bancaria)( |$)/], ['agencia', /^agencia( |$)/], ['conta', /^conta( |$)/], ['PIX', /^(pix|chave de pagamento)( |$)/],
  ] as const : [];
  for (const sheet of sheets) {
    const used = new Set<string>();
    const matches: NonNullable<InterpretationMapping['sourceColumns']> = [];
    for (const [kind, pattern] of kinds) {
      const column = sheet.columns.find((item) => !used.has(item.id) && pattern.test(normalizeSemanticText(item.sourceHeader)));
      if (!column) continue;
      used.add(column.id);
      matches.push({ sheetName: sheet.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, prefix: kind === 'numero' ? 'nº ' : '' });
    }
    if (matches.length >= 2) return matches;
  }
  return [];
}

export function confirmInterpretation(mapping: InterpretationMapping, candidate: InterpretationCandidate): InterpretationMapping {
  return { ...mapping, status: 'manual_confirmed', selected: candidate, score: candidate.score, decisionReason: 'Origem confirmada explicitamente pelo usuário.' };
}

export function findValueConflicts(
  mapping: InterpretationMapping,
  sheets: readonly SpreadsheetSheet[],
  selectedRows: Readonly<Record<string, number>>,
): InterpretationCandidate[] {
  if (!mapping.selected) return [];
  const selectedSheet = sheets.find((sheet) => sheet.name === mapping.selected?.sheetName);
  const selectedRow = selectedSheet?.rows[selectedRows[mapping.selected.sheetName] ?? 0];
  const selectedValue = String(selectedRow?.[mapping.selected.columnKey] ?? '').trim();
  if (!selectedValue) return [];
  const alternatives = mapping.candidates.filter((candidate) => candidate.columnId !== mapping.selected?.columnId && candidate.score >= 50);
  return [mapping.selected, ...alternatives.filter((candidate) => {
    const sheet = sheets.find((item) => item.name === candidate.sheetName);
    const value = String(sheet?.rows[selectedRows[candidate.sheetName] ?? 0]?.[candidate.columnKey] ?? '').trim();
    return value.length > 0 && value !== selectedValue;
  })];
}

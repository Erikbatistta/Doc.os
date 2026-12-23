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
  const genericAnchor = ['numero', 'n', 'nº', 'n°', 'valor', 'texto'].includes(anchor);
  if (anchor && anchor === header && (!semanticKey || !genericAnchor)) return 50;
  if (!semanticKey) return 0;
  const concept = semanticConcepts.find((entry) => entry.key === semanticKey);
  if (!concept) return 0;
  if (semanticKey === 'representative_name' && /\b(nome|representante)\b/.test(header) && /\b(rep|representante|socio|responsavel)\b/.test(header)) return 48;
  if (semanticKey === 'prazo_dias' && /\b(prazo|dias|pagamento)\b/.test(header)) return 48;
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
    contracting_party: ['contratante', 'empresa', 'juridico', 'cnpj', 'sede'],
    representative: ['representante', 'socio', 'responsavel', 'rep'],
    service_provider: ['contratado', 'prestador', 'freelancer', 'profissional'],
    address_contacts: ['endereco', 'telefone', 'contato', 'email', 'cep'],
    bank_details: ['banco', 'agencia', 'conta', 'pix'],
    event_details: ['evento', 'local', 'data', 'turno'],
    payment_terms: ['pagamento', 'valor', 'remuneracao', 'cache', 'prazo', 'dias', 'transferencia'],
    signatures: ['assinatura', 'testemunha'],
  };
  const positives = sectionTerms[anchor.section] ?? [];
  const wrongParty = (anchor.section === 'contracting_party' && /contratad|prestador|representante|\brep\b/.test(header))
    || (anchor.section === 'service_provider' && /contratante|empresa|representante|\brep\b|socio|responsavel|\bsede\b/.test(header))
    || (anchor.section === 'representative' && /contratad|prestador|contratante|empresa|\bsede\b/.test(header));
  if (wrongParty) return { score: -35, reason: `Cabeçalho conflita com a parte identificada na seção ${anchor.section}.` };
  if (positives.some((term) => header.includes(normalizeSemanticText(term)))) return { score: 20, reason: `Cabeçalho compatível com a seção ${anchor.section}.` };
  if (anchor.section === 'service_provider' && !/representante|contratante|empresa/.test(header)) return { score: 20, reason: 'Coluna genérica compatível com a seção do contratado.' };
  const profileContext = serviceContractProfile.contextCompatibility(anchor.section, sourceHeader);
  if (profileContext === 'negative') return { score: -25, reason: 'O perfil de contrato identifica contexto de parte incompatível.' };
  return { score: 0, reason: 'O cabeçalho não confirma nem contradiz a seção do documento.' };
}

function scoreCandidate(anchor: DocumentAnchor, sheet: SpreadsheetSheet, columnIndex: number, resolvedConcept: typeof semanticConcepts[number] | null): InterpretationCandidate {
  const column = sheet.columns[columnIndex];
  const concept = resolvedConcept;
  const key = concept?.key ?? null;
  const normalizedHeader = normalizeSemanticText(column.sourceHeader);
  if (anchor.section === 'contracting_party' || anchor.section === 'representative') {
    const marker = anchor.section === 'representative'
      ? /\b(rep|representante|socio|responsavel)\b/u.test(normalizedHeader)
      : /\b(contratante|empresa|sede|juridico|cnpj)\b/u.test(normalizedHeader);
    const semanticMatch = !!concept && aliasScore(anchor.label, column.sourceHeader, key) >= 45;
    if (!marker || !semanticMatch) {
      const reason = !marker
        ? `A coluna não identifica explicitamente ${anchor.section === 'representative' ? 'representante' : 'contratante/empresa/sede'}.`
        : 'A coluna pertence à parte correta, mas não corresponde ao mesmo conceito semântico.';
      return { sheetName: sheet.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, score: 0, evidences: [reason], rejectedReasons: [reason] };
    }
  }
  if (key === 'pix') {
    const explicitPixHeader = /^(?:pix|chave pix|chave de pagamento(?: pix)?)(?: |$)/u.test(normalizedHeader);
    const reason = explicitPixHeader ? 'Cabeçalho identificado explicitamente como chave PIX.' : 'A coluna não está identificada como PIX; o formato do valor não substitui o rótulo semântico.';
    return { sheetName: sheet.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, score: explicitPixHeader ? 96 : 0, evidences: [reason], rejectedReasons: explicitPixHeader ? [] : [reason] };
  }
  if (key === 'dados_bancarios_pix') {
    const directBankColumn = /^(?:dados bancarios(?: pix)?|informacoes bancarias|conta bancaria|dados para pagamento|chave pix|pix)(?: |$)/u.test(normalizedHeader);
    const score = directBankColumn ? 95 : 0;
    const reason = directBankColumn ? 'Coluna única identificada explicitamente como dados bancários ou PIX.' : 'Coluna sem rótulo explícito de dados bancários ou PIX.';
    return { sheetName: sheet.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, score, evidences: [reason], rejectedReasons: directBankColumn ? [] : [reason] };
  }
  if ((key === 'rg' || key === 'cpf') && anchor.section === 'service_provider') {
    const directIdentityHeader = key === 'rg'
      ? /^(?:rg|identidade|registro geral)(?: |$)/u.test(normalizedHeader)
      : /^(?:cpf|cadastro de pessoa fisica)(?: |$)/u.test(normalizedHeader);
    const belongsToAnotherParty = /contratante|empresa|representante|\brep\b|socio|responsavel|\bsede\b/u.test(normalizedHeader);
    if (directIdentityHeader && !belongsToAnotherParty) {
      return {
        sheetName: sheet.name,
        columnId: column.id,
        column: column.sourceHeader,
        columnKey: column.header,
        score: 94,
        evidences: [`Rótulo contextual ${key.toUpperCase()} corresponde diretamente ao cabeçalho da coluna no escopo do contratado.`],
        rejectedReasons: [],
      };
    }
  }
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
    const combinedContext = normalizeSemanticText(`${anchor.precedingLabel ?? ''} ${anchor.label}`);
    const normalizedAnchorLabel = normalizeSemanticText(anchor.label);
    const genericAnchorLabel = ['numero', 'n', 'valor', 'texto'].includes(normalizedAnchorLabel) || /n[\u00ba\u00b0]/u.test(normalizedAnchorLabel);
    const contextualConcept = /\bcpf\b/.test(combinedContext) ? 'cpf'
      : /\b(rg|identidade|registro geral)\b/.test(combinedContext) ? 'rg'
        : /\b(e mail|email)\b/.test(combinedContext) ? 'email'
          : /\b(telefone|celular|whatsapp)\b/.test(combinedContext) ? 'phone'
        : /\bchave pix\b|\bpix\b/.test(normalizeSemanticText(anchor.precedingLabel ?? '')) ? 'pix'
          : /dados bancarios|informacoes bancarias|conta bancaria|dados para pagamento/.test(combinedContext) ? 'dados_bancarios_pix'
              : /representante legal|nome do representante|representante da contratante/.test(combinedContext) ? 'representative_name'
              : /\b(prazo|dias uteis|data limite)\b/.test(combinedContext) ? 'prazo_dias' : null;
    const immediateIdentityConcept = genericAnchorLabel && (contextualConcept === 'cpf' || contextualConcept === 'rg')
      ? contextualConcept : null;
    const conceptKey = immediateIdentityConcept ?? anchor.semanticKey;
    const concept = conceptKey ? semanticConcepts.find((item) => item.key === conceptKey) ?? null
      : (genericAnchorLabel ? null : resolveSemanticConcept(anchor.label)) ?? (contextualConcept ? semanticConcepts.find((item) => item.key === contextualConcept) ?? null : null);
    const all = sheets.flatMap((sheet) => sheet.columns.map((_, columnIndex) => scoreCandidate(anchor, sheet, columnIndex, concept)))
      .sort((a, b) => b.score - a.score || a.sheetName.localeCompare(b.sheetName) || a.column.localeCompare(b.column));
    if (anchor.protectedFixed) return { anchor, semanticKey: null, status: 'not_found', score: 0, selected: null, candidates: all, rejectedCandidates: all, decisionReason: 'Campo protegido bloqueado. Autorize a edição e confirme uma origem manualmente.' };
    const compositeContext = `${anchor.precedingLabel ?? ''} ${anchor.label}`;
    const detectedParts = detectCompositeParts(compositeContext, anchor.section, sheets);
    const explicitPixContext = concept?.key === 'pix';
    const singleDirectPix = concept?.key === 'dados_bancarios_pix' && detectedParts.length === 1
      && /^(?:chave pix|pix)(?: |$)/u.test(normalizeSemanticText(detectedParts[0]?.column ?? ''));
    const compositeParts = explicitPixContext || singleDirectPix ? [] : detectedParts;
    const exactCompositeColumn = !!all[0] && normalizeSemanticText(anchor.label) === normalizeSemanticText(all[0].column);
    if (compositeParts.length >= 2 && !exactCompositeColumn) {
      const complete = compositeComplete(compositeContext, compositeParts, sheets);
      const score = complete ? Math.max(90, Math.min(98, 78 + compositeParts.length * 2)) : Math.min(79, 52 + compositeParts.length * 5);
      const status = complete && score >= threshold ? 'auto_approved' : 'needs_confirmation';
      return { anchor, semanticKey: concept?.key ?? null, status, score, selected: null, candidates: all, rejectedCandidates: all.filter((item) => item.score < 50), sourceColumns: compositeParts, decisionReason: `${status === 'auto_approved' ? 'Composição determinística aprovada' : 'Composição determinística proposta'} com ${compositeParts.length} colunas da mesma aba; pontuação explicável ${score}/100.` };
    }
    const best = all[0];
    const second = all[1];
    const margin = best ? best.score - (second?.score ?? 0) : 0;
    const candidateCollision = !!best && !!second && best.score >= 50 && best.score === second.score;
    const normalizedAnchor = normalizeText(anchor.label);
    const datePart = normalizedAnchor === 'dia' || normalizedAnchor === 'mes';
    const dateCandidates = datePart ? all.filter((item) => sheets.find((sheet) => sheet.name === item.sheetName)?.columns.find((column) => column.id === item.columnId)?.profile === 'date' && (anchor.section === 'closing_date' ? /assinatura/u.test(normalizeSemanticText(item.column)) : true)) : [];
    const selectedBest = dateCandidates.length === 1 ? dateCandidates[0] : best;
    const finalScore = dateCandidates.length === 1 ? Math.max(anchor.section === 'closing_date' ? 85 : 82, selectedBest.score) : best?.score ?? 0;
    const highConfidenceScope = (['service_provider', 'closing_date', 'payment_terms'].includes(anchor.section) || concept?.key === 'dados_bancarios_pix' || concept?.key === 'pix') && !!concept && finalScore >= 82;
    const status = !selectedBest || finalScore < 50 ? 'not_found' : finalScore >= threshold && (dateCandidates.length === 1 || margin >= 15 || highConfidenceScope) && !candidateCollision ? 'auto_approved' : 'needs_confirmation';
    const decisionReason = status === 'auto_approved'
      ? `Aprovado automaticamente: pontuação ${best.score}/100 e vantagem de ${margin} pontos sobre o segundo candidato.`
      : status === 'not_found' ? `Nenhum candidato atingiu o mínimo de 50 pontos${best ? `; maior pontuação ${best.score}/100` : ''}.`
        : candidateCollision ? `Empate em ${best?.score ?? 0}/100; confirmação obrigatória.`
          : `Pontuação ${best?.score ?? 0}/100 ou vantagem de ${margin} insuficiente para aprovação automática.`;
    const rejectedCandidates = all.filter((candidate) => candidate !== best || candidate.score < 50).map((candidate) => ({ ...candidate, rejectedReasons: candidate.rejectedReasons.length ? candidate.rejectedReasons : [candidate.score === second?.score ? 'Empate com outro candidato; confirmação necessária.' : 'Pontuação inferior ao candidato selecionado.'] }));
    const isDate = dateCandidates.length === 1 && selectedBest === dateCandidates[0];
    return { anchor, semanticKey: concept?.key ?? (isDate ? 'date' : null), status, score: finalScore, selected: status === 'not_found' ? null : selectedBest, transform: isDate ? (normalizedAnchor === 'dia' ? 'day' : 'month_name') : undefined, candidates: all, rejectedCandidates, decisionReason };
  });
}

function detectCompositeParts(label: string, section: DocumentAnchor['section'], sheets: readonly SpreadsheetSheet[]): NonNullable<InterpretationMapping['sourceColumns']> {
  const normalized = normalizeSemanticText(label);
  const address = /endereco|logradouro|bairro|cep/.test(normalized) && /,|completo|logradouro|cep/.test(normalized);
  const bank = /banco|agencia|conta|pix|pagamento|informacoes bancarias/.test(normalized)
    && /inserir|dados|informacoes|banco|agencia|conta|pix/.test(normalized);
  const kinds = address ? [
    ['logradouro', /^(logradouro|endereco|rua|avenida)( |$)/], ['numero', /^(numero|n)( |$)/], ['complemento', /^(complemento|apto|sala)( |$)/],
    ['bairro', /^bairro( |$)/], ['cidade/UF', /^(cidade|municipio|uf|estado|cidade uf)( |$)/], ['CEP', /^(cep|codigo postal)( |$)/],
  ] as const : bank ? [
    ['banco', /^(banco|nome banco|nome da instituicao|instituicao(?: financeira| bancaria)?|banco instituicao)( |$)/],
    ['agencia', /^(agencia|agencia bancaria|agencia do banco|ag banc|ag bancaria|ag|agencia do contratado|agencia do prestador)( |$)/],
    ['conta', /^(conta|numero conta|numero da conta|n conta|cc|c\/c)( |$)/],
    ['tipo conta', /^(tipo conta|tipo de conta|modalidade conta|modalidade de conta)( |$)/],
    ['PIX', /^(pix|chave pix|chave de pagamento)( |$)/],
  ] as const : [];
  for (const sheet of sheets) {
    const used = new Set<string>();
    const matches: NonNullable<InterpretationMapping['sourceColumns']> = [];
    for (const [kind, pattern] of kinds) {
      const column = sheet.columns.find((item) => {
        if (used.has(item.id)) return false;
        const header = normalizeSemanticText(item.sourceHeader);
        if (kind === 'cidade/UF' && /estado civil/.test(header)) return false;
        const representative = /representante|\brep\b|socio|responsavel/.test(header);
        const contracting = /contratante|empresa|\bsede\b|juridico/.test(header);
        const provider = /contratado|prestador|freelancer|profissional/.test(header);
        if (section === 'service_provider' && (representative || contracting)) return false;
        if (section === 'representative' && (provider || contracting)) return false;
        if (section === 'contracting_party' && (provider || representative)) return false;
        return pattern.test(header);
      });
      if (!column) continue;
      used.add(column.id);
      const bankPrefix = kind === 'banco' ? 'Banco: ' : kind === 'agencia' ? 'Agência: ' : kind === 'conta' ? 'Conta: ' : kind === 'tipo conta' ? 'Tipo: ' : kind === 'PIX' ? 'PIX: ' : '';
      matches.push({ sheetName: sheet.name, columnId: column.id, column: column.sourceHeader, columnKey: column.header, prefix: bank ? bankPrefix : '', separator: matches.length ? bank ? ' | ' : ', ' : '' });
    }
    if (matches.length >= (bank ? 1 : 2)) return matches;
  }
  return [];
}

function compositeComplete(label: string, parts: NonNullable<InterpretationMapping['sourceColumns']>, sheets: readonly SpreadsheetSheet[]): boolean {
  const normalizedLabel = normalizeSemanticText(label);
  const bank = /banco|agencia|conta|pix|pagamento|informacoes bancarias/.test(normalizedLabel)
    && /inserir|dados|informacoes|banco|agencia|conta|pix/.test(normalizedLabel);
  const address = /endereco|logradouro|bairro|cep/.test(normalizedLabel);
  const headers = parts.map((part) => normalizeSemanticText(part.column));
  const has = (pattern: RegExp) => headers.some((header) => pattern.test(header));
  const mainComponents = address && has(/^(logradouro|endereco|rua|avenida)( |$)/)
    && has(/^(numero|n)( |$)/)
    && has(/^bairro( |$)/)
    && has(/^(cidade|municipio|uf|estado|cidade uf)( |$)/)
    && has(/^(cep|codigo postal)( |$)/);
  const bankComponents = bank && parts.length >= 1;
  const firstSheet = parts[0]?.sheetName;
  const sameSheet = !!firstSheet && parts.every((part) => part.sheetName === firstSheet);
  const reliable = parts.every((part) => {
    const column = sheets.find((sheet) => sheet.name === part.sheetName)?.columns.find((item) => item.id === part.columnId);
    return !!column && column.nonEmptyCount > 0 && column.profile !== 'empty' && column.profile !== 'mixed' && column.profileConfidence >= 0.65;
  });
  return (mainComponents || bankComponents) && sameSheet && reliable;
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

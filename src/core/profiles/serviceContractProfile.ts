import { DocumentSection } from '../types';
import { normalizeSemanticText } from '../catalog/semanticDictionary';

export interface ProfileSectionRule { section: DocumentSection; positiveTerms: readonly string[]; negativeTerms: readonly string[] }

// Generic section cues only. File-specific names, events, rates and clauses do not belong here.
const sectionRules: ReadonlyArray<{ section: DocumentSection; terms: readonly string[] }> = [
  { section: 'representative', terms: ['representante legal', 'representada por', 'representado por', 'socio administrador'] },
  { section: 'contracting_party', terms: ['contratante', 'empresa contratante'] },
  { section: 'service_provider', terms: ['contratado', 'prestador de servicos', 'profissional contratado'] },
  { section: 'bank_details', terms: ['dados bancarios', 'banco', 'agencia', 'conta bancaria', 'chave pix'] },
  { section: 'signatures', terms: ['assinaturas', 'assinam', 'local e data'] },
  { section: 'clauses', terms: ['clausula', 'rescisao', 'obrigacoes', 'disposicoes gerais', 'penalidade'] },
  { section: 'address_contacts', terms: ['endereco', 'domicilio', 'telefone', 'e-mail', 'contatos'] },
];

export const serviceContractProfile = {
  id: 'service-contract-generic',
  label: 'Perfil genérico de contrato de prestação de serviços',
  sections: sectionRules,
  sectionRules: [
    { section: 'contracting_party' as const, positiveTerms: ['contratante', 'empresa'], negativeTerms: ['contratado', 'prestador'] },
    { section: 'representative' as const, positiveTerms: ['representante', 'representada', 'administrador'], negativeTerms: ['contratado', 'prestador'] },
    { section: 'service_provider' as const, positiveTerms: ['contratado', 'prestador', 'profissional'], negativeTerms: ['contratante'] },
    { section: 'witnesses' as const, positiveTerms: ['testemunha'], negativeTerms: [] },
    { section: 'bank_details' as const, positiveTerms: ['banco', 'agencia', 'conta', 'pix'], negativeTerms: [] },
    { section: 'payment_terms' as const, positiveTerms: ['pagamento', 'remuneracao'], negativeTerms: [] },
  ] satisfies readonly ProfileSectionRule[],
  classifyText(text: string, currentSection: DocumentSection = 'general'): DocumentSection | null {
    const normalized = normalizeSemanticText(text);
    if (/^testemunhas\s*:?$/u.test(normalized)) return 'witnesses';
    if (/^[a-z ]{2,40},?\s*(?:dia|\d{1,2})\s+de\s+(?:mes|[a-z]+)\s+de\s+\d{4}$/u.test(normalized)) return 'closing_date';
    if (/\bcontratado(?:\s*\(\s*a\s*\)|\s+a)?\s*:/iu.test(text)
      || /^(?:locatario(?: a)?|comprador(?: a)?|outorgado(?: a)?|cessionario(?: a)?)(?: |$)/u.test(normalized)) return 'service_provider';
    if (/(assinam|assinatura|local e data)/u.test(normalized)) return 'signatures';
    const clauseHeading = /\bclausula\s+(?:primeira|segunda|terceira|quarta|quinta|sexta|setima|oitava|nona|decima|\w+)/u.test(normalized);
    const paymentTerms = /(pagamento|prazo|dias uteis|data limite|transferencia|remuneracao|valor do servico)/u.test(normalized);
    if ((clauseHeading || currentSection === 'clauses' || currentSection === 'payment_terms') && paymentTerms) return 'payment_terms';
    if (clauseHeading) return 'clauses';
    if (currentSection === 'service_provider') return 'service_provider';
    if (currentSection === 'payment_terms') return 'payment_terms';
    for (const rule of sectionRules) if (rule.terms.some((term) => normalized.includes(normalizeSemanticText(term)))) return rule.section;
    return null;
  },
  classifyAnchorSection(text: string, start: number, end: number, paragraphSection: DocumentSection, previousSection: DocumentSection): DocumentSection {
    const nearby = normalizeSemanticText(`${text.slice(Math.max(0, start - 60), start)} ${text.slice(start, Math.min(text.length, end + 60))}`);
    const preceding = normalizeSemanticText(text.slice(0, start));
    const clauseBefore = /\bclausula\s+(?:primeira|segunda|terceira|quarta|quinta|sexta|setima|oitava|nona|decima|\w+)/u.test(preceding);
    const paymentCue = /(pagamento|prazo|dias uteis|data limite|transferencia|remuneracao|valor do servico)/u.test(nearby);
    if (paymentCue && (clauseBefore || previousSection === 'clauses' || previousSection === 'payment_terms')) return 'payment_terms';
    const partyCues: Array<{ section: DocumentSection; pattern: RegExp }> = [
      { section: 'contracting_party', pattern: /\b(contratante|empresa contratante|com sede (?:na|no)|estabelecida em|endereco da empresa|endereco da contratante|sede empresarial)\b/gu },
      { section: 'representative', pattern: /\b(nome do representante|representante(?: legal)?|representad[oa] por(?: seu representante)?)\b/gu },
      { section: 'service_provider', pattern: /\b(contratado(?:\s*\(\s*a\s*\))?|prestador(?: de servicos)?|locatari[oa](?: a)?|comprador[oa]?|outorgad[oa]|cessionari[oa])\b/gu },
    ];
    const latestPartyCue = partyCues.flatMap(({ section, pattern }) => [...preceding.matchAll(pattern)].map((match) => ({ section, index: match.index ?? -1 })))
      .sort((left, right) => right.index - left.index)[0];
    if (latestPartyCue && latestPartyCue.index >= 0) return latestPartyCue.section;
    if (previousSection === 'service_provider' && !clauseBefore) return 'service_provider';
    return paragraphSection;
  },
  contextCompatibility(section: DocumentSection, label: string): 'positive' | 'negative' | 'neutral' {
    const normalized = normalizeSemanticText(label);
    const opposites: Partial<Record<DocumentSection, readonly string[]>> = {
      contracting_party: ['contratado', 'prestador'], representative: ['contratado', 'prestador'],
      service_provider: ['contratante'], witnesses: ['contratado', 'prestador'],
    };
    if (opposites[section]?.some((word) => normalized.includes(normalizeSemanticText(word)))) return 'negative';
    const rule = this.sectionRules.find((item) => item.section === section);
    if (rule?.positiveTerms.some((word) => normalized.includes(normalizeSemanticText(word)))) return 'positive';
    return 'neutral';
  },
};

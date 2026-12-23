import { DocumentSection } from '../types';
import { normalizeSemanticText } from '../catalog/semanticDictionary';

export interface ProfileSectionRule { section: DocumentSection; positiveTerms: readonly string[]; negativeTerms: readonly string[] }

// Generic section cues only. File-specific names, events, rates and clauses do not belong here.
const sectionRules: ReadonlyArray<{ section: DocumentSection; terms: readonly string[] }> = [
  { section: 'witnesses', terms: ['testemunhas', 'testemunha'] },
  { section: 'representative', terms: ['representante legal', 'representada por', 'representado por', 'socio administrador'] },
  { section: 'contracting_party', terms: ['contratante', 'empresa contratante'] },
  { section: 'service_provider', terms: ['contratado', 'prestador de servicos', 'profissional contratado'] },
  { section: 'bank_details', terms: ['dados bancarios', 'banco', 'agencia', 'conta bancaria', 'chave pix'] },
  { section: 'payment_terms', terms: ['condicoes de pagamento', 'pagamento', 'remuneracao', 'forma de pagamento'] },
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
  classifyText(text: string): DocumentSection | null {
    const normalized = normalizeSemanticText(text);
    for (const rule of sectionRules) if (rule.terms.some((term) => normalized.includes(normalizeSemanticText(term)))) return rule.section;
    return null;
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

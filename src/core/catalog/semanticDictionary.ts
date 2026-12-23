import { SpreadsheetColumn, ValueProfile } from '../types';

export type SemanticKey = ValueProfile | 'company_name' | 'representative_name' | 'prazo_dias' | 'dados_bancarios_pix' | 'nationality' | 'marital_status' | 'profession' | 'event_name' | 'event_location' | 'event_shift' | 'service_role' | 'bank_name';
export interface SemanticConcept { key: SemanticKey; canonical: string; aliases: readonly string[]; expectedProfiles: readonly ValueProfile[]; positiveContext: readonly string[]; negativeContext: readonly string[] }

export const semanticConcepts: readonly SemanticConcept[] = [
  { key: 'company_name', canonical: 'empresa contratante', aliases: ['razao social', 'nome da empresa', 'empresa contratante', 'nome fantasia', 'contratante'], expectedProfiles: ['name', 'text'], positiveContext: ['contratante', 'empresa'], negativeContext: ['contratado', 'prestador'] },
  { key: 'representative_name', canonical: 'representante legal', aliases: ['representante legal', 'representante', 'responsavel legal', 'socio administrador'], expectedProfiles: ['name', 'text'], positiveContext: ['representante'], negativeContext: ['prestador'] },
  { key: 'prazo_dias', canonical: 'prazo em dias', aliases: ['prazo dias', 'prazo em dias', 'dias uteis', 'prazo de pagamento'], expectedProfiles: ['number', 'text'], positiveContext: ['pagamento'], negativeContext: [] },
  { key: 'dados_bancarios_pix', canonical: 'dados bancários e PIX', aliases: ['dados bancarios', 'dados para pagamento', 'chave pix', 'pix'], expectedProfiles: ['text', 'pix'], positiveContext: ['pagamento', 'bancario'], negativeContext: [] },
  { key: 'nationality', canonical: 'nacionalidade', aliases: ['nacionalidade', 'nacionalidade do contratado'], expectedProfiles: ['text'], positiveContext: ['contratado', 'prestador'], negativeContext: ['contratante'] },
  { key: 'marital_status', canonical: 'estado civil', aliases: ['estado civil', 'situacao conjugal'], expectedProfiles: ['text'], positiveContext: ['contratado', 'prestador'], negativeContext: ['representante'] },
  { key: 'profession', canonical: 'profissao', aliases: ['profissao', 'ocupacao', 'atividade profissional'], expectedProfiles: ['text'], positiveContext: ['contratado', 'prestador'], negativeContext: ['contratante'] },
  { key: 'cpf', canonical: 'cpf', aliases: ['cpf', 'cpf do contratado', 'cpf do prestador', 'cadastro de pessoa fisica', 'documento pessoal'], expectedProfiles: ['cpf'], positiveContext: ['contratado', 'prestador', 'pessoa fisica'], negativeContext: ['contratante', 'cnpj'] },
  { key: 'cnpj', canonical: 'cnpj', aliases: ['cnpj', 'cadastro nacional da pessoa juridica', 'documento da empresa'], expectedProfiles: ['cnpj'], positiveContext: ['contratante', 'empresa', 'pessoa juridica'], negativeContext: ['contratado', 'cpf'] },
  { key: 'rg', canonical: 'rg', aliases: ['rg', 'identidade', 'registro geral'], expectedProfiles: ['rg'], positiveContext: ['contratado', 'prestador'], negativeContext: ['cnpj'] },
  { key: 'cep', canonical: 'cep', aliases: ['cep', 'codigo postal'], expectedProfiles: ['cep'], positiveContext: ['endereco'], negativeContext: [] },
  { key: 'phone', canonical: 'telefone', aliases: ['telefone', 'celular', 'whatsapp', 'fone', 'contato telefonico'], expectedProfiles: ['phone'], positiveContext: ['contato'], negativeContext: [] },
  { key: 'email', canonical: 'e-mail', aliases: ['email', 'e mail', 'correio eletronico'], expectedProfiles: ['email'], positiveContext: ['contato'], negativeContext: [] },
  { key: 'date', canonical: 'data', aliases: ['data', 'data do evento', 'dia', 'data de nascimento', 'periodo'], expectedProfiles: ['date'], positiveContext: ['evento', 'nascimento', 'assinatura'], negativeContext: [] },
  { key: 'currency', canonical: 'valor', aliases: ['valor', 'valor total', 'remuneracao', 'pagamento', 'cache', 'preco', 'valor do servico'], expectedProfiles: ['currency'], positiveContext: ['pagamento', 'servico'], negativeContext: [] },
  { key: 'event_name', canonical: 'evento', aliases: ['evento', 'nome do evento', 'nome da festa', 'festival'], expectedProfiles: ['name', 'text'], positiveContext: ['evento'], negativeContext: ['data de nascimento'] },
  { key: 'event_location', canonical: 'local do evento', aliases: ['local do evento', 'local', 'espaco do evento', 'venue'], expectedProfiles: ['address', 'name', 'text'], positiveContext: ['evento', 'local'], negativeContext: ['endereco residencial'] },
  { key: 'event_shift', canonical: 'turno do evento', aliases: ['turno', 'horario', 'jornada', 'escala de trabalho'], expectedProfiles: ['text', 'date'], positiveContext: ['evento', 'trabalho'], negativeContext: [] },
  { key: 'service_role', canonical: 'funcao no evento', aliases: ['funcao', 'cargo', 'atividade', 'posto de trabalho', 'servico contratado'], expectedProfiles: ['text', 'name'], positiveContext: ['servico', 'evento'], negativeContext: [] },
  { key: 'bank_name', canonical: 'banco', aliases: ['banco', 'instituicao bancaria'], expectedProfiles: ['name', 'text'], positiveContext: ['bancario'], negativeContext: [] },
  { key: 'pix', canonical: 'chave pix', aliases: ['pix', 'chave pix', 'chave de pagamento'], expectedProfiles: ['pix'], positiveContext: ['bancario', 'pagamento'], negativeContext: ['contratante'] },
  { key: 'bank_branch', canonical: 'agencia', aliases: ['agencia', 'agencia bancaria'], expectedProfiles: ['bank_branch'], positiveContext: ['bancario'], negativeContext: [] },
  { key: 'bank_account', canonical: 'conta', aliases: ['conta', 'conta bancaria', 'numero da conta'], expectedProfiles: ['bank_account'], positiveContext: ['bancario'], negativeContext: ['contato'] },
  { key: 'name', canonical: 'nome', aliases: ['nome', 'nome completo', 'razao social', 'contratado', 'prestador', 'representante', 'contratante'], expectedProfiles: ['name', 'text'], positiveContext: ['contratado', 'prestador', 'representante', 'contratante'], negativeContext: [] },
  { key: 'address', canonical: 'endereco', aliases: ['endereco', 'logradouro', 'rua', 'domicilio', 'residencia'], expectedProfiles: ['address', 'text'], positiveContext: ['contato', 'residencial'], negativeContext: [] },
];

export function normalizeSemanticText(value: string): string {
  return value.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[()[\]{}:;,.]/g, ' ').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Picks the most likely primary-person identifier column without relying on position. */
export function selectPrimaryPersonColumn(columns: readonly Pick<SpreadsheetColumn, 'header' | 'sourceHeader' | 'index'>[]): string | null {
  const ranked = columns.flatMap((column) => {
    const name = normalizeSemanticText(column.sourceHeader);
    if (/(^| )(rep|representante|contratante|empresa contratante|razao social)( |$)/u.test(name) || /(?:^| )(?:id|codigo)(?: |$)/u.test(name)) return [];
    const direct = /\b(nome completo|nome do prestador|prestador|contratado|staff|cliente|profissional)\b/u.test(name);
    const semanticName = resolveSemanticConcept(name)?.key === 'name';
    if (!direct && !semanticName) return [];
    const rank = /\bnome completo\b/u.test(name) ? 0 : /\b(nome do prestador|prestador|contratado|profissional|staff|cliente)\b/u.test(name) ? 1 : 2;
    return [{ column, rank }];
  }).sort((left, right) => left.rank - right.rank || left.column.index - right.column.index);
  return ranked[0]?.column.header ?? columns[0]?.header ?? null;
}

export function resolveSemanticConcept(label: string): SemanticConcept | null {
  const normalized = normalizeSemanticText(label);
  if (!normalized) return null;
  for (const concept of semanticConcepts) {
    if (concept.aliases.some((alias) => normalizeSemanticText(alias) === normalized)) return concept;
  }
  const matches = semanticConcepts.filter((concept) => concept.aliases.some((alias) => {
    const key = normalizeSemanticText(alias);
    return key.length > 3 && (normalized.startsWith(`${key} `) || normalized.endsWith(` ${key}`));
  }));
  return matches.length === 1 ? matches[0] : null;
}

function digits(value: string): string { return value.replace(/\D/g, ''); }
function validCpf(value: string): boolean {
  const cpf = digits(value);
  if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false;
  const calc = (length: number) => { let sum = 0; for (let i = 0; i < length; i += 1) sum += Number(cpf[i]) * (length + 1 - i); const rest = (sum * 10) % 11; return rest === 10 ? 0 : rest; };
  return calc(9) === Number(cpf[9]) && calc(10) === Number(cpf[10]);
}
function validCnpj(value: string): boolean {
  const cnpj = digits(value);
  if (cnpj.length !== 14 || /^(\d)\1+$/.test(cnpj)) return false;
  const check = (size: number) => { const weights = size === 12 ? [5,4,3,2,9,8,7,6,5,4,3,2] : [6,5,4,3,2,9,8,7,6,5,4,3,2]; const sum = weights.reduce((total, weight, index) => total + Number(cnpj[index]) * weight, 0); const remainder = sum % 11; return remainder < 2 ? 0 : 11 - remainder; };
  return check(12) === Number(cnpj[12]) && check(13) === Number(cnpj[13]);
}

export function inferValueProfile(raw: unknown): ValueProfile {
  const value = String(raw ?? '').trim();
  if (!value) return 'empty';
  if (validCpf(value)) return 'cpf';
  if (validCnpj(value)) return 'cnpj';
  if (/^\d{5}-?\d{3}$/.test(value)) return 'cep';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'email';
  if (/^(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,3}\)?[\s.-]?)?\d{4,5}[\s.-]?\d{4}$/.test(value)) return 'phone';
  if (/^(?:\d{4,6}|\d{1,3}-\d{1,2})$/.test(value)) return 'bank_branch';
  if (/^\d{5,20}(?:-\d{1,2})?$/.test(value)) return 'bank_account';
  if (/^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/. -]\d{1,2}[/. -]\d{2,4})$/.test(value) || /^\d{1,2}\s+de\s+\p{L}+\s+de\s+\d{4}$/iu.test(value)) return 'date';
  if (/^(?:R\$\s*)?-?\d{1,3}(?:\.\d{3})*(?:,\d{2})$|^(?:R\$\s*)?-?\d+(?:\.\d{2})$/i.test(value)) return 'currency';
  if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(value) || /^\+?\d{10,14}$/.test(digits(value)) || validCpf(value) || validCnpj(value) || /^[\da-f-]{32,36}$/i.test(value)) return 'pix';
  if (/^[A-Z0-9]{1,3}\s?\d{1,12}(?:-[\da-z])?$/i.test(value) && /\d/.test(value)) return 'rg';
  if (/\b(?:rua|avenida|av\.|travessa|rodovia|alameda|praça)\b/i.test(value)) return 'address';
  if (/^[\p{Lu}][\p{L}'’-]+(?:\s+[\p{L}'’-]+){1,5}$/u.test(value)) return 'name';
  if (/^-?\d+(?:[.,]\d+)?$/.test(value)) return 'number';
  return 'text';
}

export function validateValueProfile(raw: unknown, expected: ValueProfile): boolean {
  const observed = inferValueProfile(raw);
  if (expected === 'pix') return ['cpf', 'cnpj', 'email', 'phone'].includes(observed) || /^[\da-f-]{32,36}$/i.test(String(raw ?? '').trim());
  if (expected === 'text') return observed !== 'empty';
  if (expected === 'name') return observed === 'name';
  if (expected === 'address') return observed === 'address';
  if (expected === 'bank_account') return ['bank_account', 'bank_branch', 'number'].includes(observed);
  if (expected === 'currency') return ['currency', 'number'].includes(observed);
  return observed === expected;
}

import { describe, expect, it } from 'vitest';
import { normalizeSelectSearch } from '../AppSelect';

describe('normalização da pesquisa dos seletores', () => {
  it('ignora caixa, acentos e espaços nas extremidades', () => {
    expect(normalizeSelectSearch('  Agência de Pagamento  ')).toBe('agencia de pagamento');
    expect(normalizeSelectSearch('AGENCIA DE PAGAMENTO')).toBe('agencia de pagamento');
  });
});

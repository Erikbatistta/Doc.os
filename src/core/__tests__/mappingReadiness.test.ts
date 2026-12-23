import { describe, expect, it } from 'vitest';
import { hasCompleteMappingSet } from '../engine/mappingReadiness';
import type { DocumentAnchor, InterpretationMapping } from '../types';

const anchor: DocumentAnchor = { id: 'a1', label: 'número', sourceText: '[número]', kind: 'bracket', section: 'service_provider', xmlPart: 'word/document.xml', paragraphIndex: 1, start: 8, end: 16, insertion: false, protectedFixed: false, semanticKey: 'rg' };
const mapping: InterpretationMapping = { anchor, semanticKey: 'rg', status: 'auto_approved', score: 95, selected: null, candidates: [], rejectedCandidates: [], decisionReason: 'Fixture.' };

describe('prontidão de mapeamentos do documento atual', () => {
  it('aguarda enquanto falta interpretação e libera apenas o conjunto completo', () => {
    expect(hasCompleteMappingSet([anchor], [])).toBe(false);
    expect(hasCompleteMappingSet([anchor], [mapping])).toBe(true);
    expect(hasCompleteMappingSet([], [])).toBe(true);
  });

  it('recusa mapeamento antigo com a mesma posição, mas rótulo ou conceito diferentes', () => {
    const stale = { ...mapping, anchor: { ...anchor, label: 'CPF', semanticKey: 'cpf' }, semanticKey: 'cpf' };
    expect(hasCompleteMappingSet([anchor], [stale])).toBe(false);
  });
});

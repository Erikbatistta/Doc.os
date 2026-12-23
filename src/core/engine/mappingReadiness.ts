import type { DocumentAnchor, InterpretationMapping } from '../types';

/** Returns true only when every current document anchor has exactly one mapping. */
export function hasCompleteMappingSet(
  anchors: readonly DocumentAnchor[],
  mappings: readonly InterpretationMapping[],
): boolean {
  if (anchors.length !== mappings.length) return false;
  const currentById = new Map(anchors.map((anchor) => [anchor.id, anchor]));
  const mappedIds = new Set<string>();
  for (const mapping of mappings) {
    const current = currentById.get(mapping.anchor.id);
    if (!current || mappedIds.has(mapping.anchor.id)) return false;
    if (current.label !== mapping.anchor.label || current.sourceText !== mapping.anchor.sourceText
      || current.section !== mapping.anchor.section || current.xmlPart !== mapping.anchor.xmlPart
      || current.paragraphIndex !== mapping.anchor.paragraphIndex || current.start !== mapping.anchor.start
      || current.end !== mapping.anchor.end || current.semanticKey !== mapping.anchor.semanticKey
      || current.protectedFixed !== mapping.anchor.protectedFixed) return false;
    mappedIds.add(mapping.anchor.id);
  }
  return mappedIds.size === anchors.length;
}

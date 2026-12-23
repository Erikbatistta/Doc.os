import type { DocumentAnchor } from '../types';
import { removeFieldHighlightsFromDocx } from './docxHighlightCleaner';

export interface DocxExportVariants {
  highlighted: Blob;
  clean: Blob;
  selected: Blob;
}

export function buildDocxExportVariants(
  originalBuffer: ArrayBuffer,
  filledBlob: Blob,
  anchors: readonly DocumentAnchor[],
  keepOriginalHighlights = false,
): Promise<DocxExportVariants> {
  return filledBlob.arrayBuffer().then((filledBuffer) => {
    const highlighted = new Blob([filledBuffer], { type: filledBlob.type });
    const clean = new Blob([removeFieldHighlightsFromDocx(originalBuffer, filledBuffer, anchors)], { type: filledBlob.type });
    return { highlighted, clean, selected: keepOriginalHighlights ? highlighted : clean };
  });
}

export function selectDocxExportVariant(variants: Pick<DocxExportVariants, 'highlighted' | 'clean'>, keepOriginalHighlights: boolean): Blob {
  return keepOriginalHighlights ? variants.highlighted : variants.clean;
}

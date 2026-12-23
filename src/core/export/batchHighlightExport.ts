import type { DocumentAnchor } from '../types';
import type { BatchResult } from '../engine/batchProcessor';
import { removeFieldHighlightsFromDocx } from './docxHighlightCleaner';

export function applyBatchHighlightPreference(
  batch: BatchResult,
  originalTemplate: ArrayBuffer,
  anchors: readonly DocumentAnchor[],
  keepOriginalHighlights: boolean,
): BatchResult {
  if (keepOriginalHighlights) return batch;
  return {
    ...batch,
    items: batch.items.map((item) => item.docxBuffer && item.fileName.toLowerCase().endsWith('.docx')
      ? { ...item, docxBuffer: removeFieldHighlightsFromDocx(originalTemplate, item.docxBuffer, anchors) }
      : item),
  };
}

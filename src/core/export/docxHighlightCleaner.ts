import PizZip from 'pizzip';
import type { DocumentAnchor } from '../types';
import { locateTextRange, xmlTextForAnchor } from '../readers/docxReader';

interface ParagraphTarget { xmlPart: string; paragraphIndex: number; runIndexes: Set<number> }

/** Removes highlight and run shading only from runs that contain document anchors. */
export function removeFieldHighlightsFromDocx(
  originalBuffer: ArrayBuffer,
  generatedBuffer: ArrayBuffer,
  anchors: readonly DocumentAnchor[],
): ArrayBuffer {
  const original = new PizZip(originalBuffer);
  const output = new PizZip(generatedBuffer);
  const targets = new Map<string, ParagraphTarget>();

  for (const anchor of anchors) {
    const key = `${anchor.xmlPart}::${anchor.paragraphIndex}`;
    const originalXml = original.file(anchor.xmlPart)?.asText();
    if (!originalXml) continue;
    const paragraph = xmlTextForAnchor(originalXml, anchor.paragraphIndex)?.paragraphXml;
    if (!paragraph) continue;
    const ranges = locateTextRange(paragraph, anchor.start, anchor.end);
    const runs = [...paragraph.matchAll(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g)];
    const runIndexes = targets.get(key)?.runIndexes ?? new Set<number>();
    for (const range of ranges) {
      const runIndex = runs.findIndex((run) => {
        const start = run.index ?? 0;
        return range.xmlStart >= start && range.xmlEnd <= start + run[0].length;
      });
      if (runIndex >= 0) runIndexes.add(runIndex);
    }
    targets.set(key, { xmlPart: anchor.xmlPart, paragraphIndex: anchor.paragraphIndex, runIndexes });
  }

  for (const target of targets.values()) {
    if (!target.runIndexes.size) continue;
    const outputXml = output.file(target.xmlPart)?.asText();
    if (!outputXml) continue;
    const outputParagraph = xmlTextForAnchor(outputXml, target.paragraphIndex);
    if (!outputParagraph) continue;
    const runs = [...outputParagraph.paragraphXml.matchAll(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g)];
    let paragraphXml = outputParagraph.paragraphXml;
    for (const runIndex of [...target.runIndexes].sort((a, b) => b - a)) {
      const run = runs[runIndex];
      if (!run) continue;
      const runXml = run[0];
      const cleanRun = runXml.replace(/<w:rPr(?:\s[^>]*)?>[\s\S]*?<\/w:rPr>/g, (properties) => properties
        .replace(/<w:highlight\b[^>]*\/>|<w:highlight\b[^>]*>[\s\S]*?<\/w:highlight>/g, '')
        .replace(/<w:shd\b[^>]*\/>|<w:shd\b[^>]*>[\s\S]*?<\/w:shd>/g, ''));
      const start = run.index ?? 0;
      paragraphXml = `${paragraphXml.slice(0, start)}${cleanRun}${paragraphXml.slice(start + runXml.length)}`;
    }
    const start = outputParagraph.paragraphStart;
    output.file(target.xmlPart, `${outputXml.slice(0, start)}${paragraphXml}${outputXml.slice(start + outputParagraph.paragraphXml.length)}`);
  }

  return output.generate({ type: 'arraybuffer', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

export interface IntegrityPage { id: string; visualHash: string; histogram: readonly number[]; contrast: number; edgeEnergy: number; ocrText: string; ocrConfidence?: number }
export interface IntegrityAlert { code: 'possible_duplicate' | 'sequence_gap' | 'sequence_order' | 'low_legibility' | 'short_ocr'; pageIds: string[]; message: string; severity: 'warning' | 'info' }
export interface IntegrityReport { alerts: IntegrityAlert[]; pageNumbers: Array<{ pageId: string; current: number; total?: number }> }

function hammingHex(left: string, right: string): number {
  const max = Math.max(left.length, right.length); let difference = 0;
  for (let index = 0; index < max; index += 1) {
    const a = Number.parseInt(left[index] ?? '0', 16); const b = Number.parseInt(right[index] ?? '0', 16);
    let value = a ^ b;
    while (value) { difference += value & 1; value >>>= 1; }
  }
  return difference;
}
function histogramDistance(left: readonly number[], right: readonly number[]): number {
  return left.reduce((sum, value, index) => sum + Math.abs(value - (right[index] ?? 0)), 0) / 2;
}
function extractPageNumber(text: string): { current: number; total?: number } | null {
  const normalized = text.replace(/\s+/g, ' ');
  const explicit = /(?:p[aá]gina|p[aá]g\.?)[\s:#-]*(\d{1,4})(?:\s+de\s+(\d{1,4}))?/i.exec(normalized);
  if (explicit) return { current: Number(explicit[1]), total: explicit[2] ? Number(explicit[2]) : undefined };
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const line of [...lines.slice(0, 3), ...lines.slice(-3)]) {
    const isolated = /^(?:[-–—|]\s*)?(\d{1,4})(?:\s*[-–—|])?$/.exec(line);
    if (isolated) return { current: Number(isolated[1]) };
  }
  return null;
}

export function checkPageIntegrity(pages: readonly IntegrityPage[]): IntegrityReport {
  const alerts: IntegrityAlert[] = [];
  const pageNumbers = pages.flatMap((page) => {
    const number = extractPageNumber(page.ocrText);
    return number ? [{ pageId: page.id, ...number }] : [];
  });
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index]!;
    for (let prior = 0; prior < index; prior += 1) {
      const other = pages[prior]!;
      const hashDistance = hammingHex(page.visualHash, other.visualHash);
      const histogramDiff = histogramDistance(page.histogram, other.histogram);
      if (hashDistance <= 5 || (hashDistance <= 10 && histogramDiff <= 0.08)) alerts.push({ code: 'possible_duplicate', pageIds: [other.id, page.id], severity: 'warning', message: `As páginas ${prior + 1} e ${index + 1} têm assinaturas visuais semelhantes; possível duplicidade.` });
    }
    const text = page.ocrText.trim();
    if (page.contrast < 35 || page.edgeEnergy < 5 || (page.ocrConfidence !== undefined && page.ocrConfidence < 45)) alerts.push({ code: 'low_legibility', pageIds: [page.id], severity: 'warning', message: `A página ${index + 1} apresenta baixo contraste, nitidez ou confiança OCR; revise a imagem.` });
    if (text.length < 24) alerts.push({ code: 'short_ocr', pageIds: [page.id], severity: 'info', message: `A extração da página ${index + 1} retornou pouco texto; a página pode estar vazia ou ilegível.` });
  }
  for (let index = 1; index < pageNumbers.length; index += 1) {
    const previous = pageNumbers[index - 1]!; const current = pageNumbers[index]!;
    if (current.current <= previous.current) alerts.push({ code: 'sequence_order', pageIds: [previous.pageId, current.pageId], severity: 'warning', message: `A sequência identificada parece fora de ordem (${previous.current} seguida de ${current.current}).` });
    else if (current.current > previous.current + 1) alerts.push({ code: 'sequence_gap', pageIds: [previous.pageId, current.pageId], severity: 'warning', message: `Possível interrupção de numeração entre as páginas ${previous.current} e ${current.current}.` });
  }
  for (const number of pageNumbers) if (number.total && number.current > number.total) alerts.push({ code: 'sequence_order', pageIds: [number.pageId], severity: 'warning', message: `A numeração identificada (${number.current} de ${number.total}) é inconsistente.` });
  return { alerts, pageNumbers };
}

export interface OcrPageInput { id: string; image: Blob }
export interface OcrPageResult { id: string; text: string; confidence: number }
export interface OcrProgress { pageId: string; pageIndex: number; pageCount: number; pageProgress: number; totalProgress: number; status: string }

export async function extractPortugueseText(
  pages: readonly OcrPageInput[],
  onProgress?: (progress: OcrProgress) => void,
): Promise<OcrPageResult[]> {
  if (!pages.length) return [];
  const { createWorker } = await import('tesseract.js');
  let activePage: { id: string; index: number } | null = null;
  activePage = { id: pages[0]!.id, index: 0 };
  onProgress?.({ pageId: activePage.id, pageIndex: 0, pageCount: pages.length, pageProgress: 0, totalProgress: 0, status: 'Carregando OCR e idioma português local' });
  const worker = await createWorker('por', 1, {
    workerPath: '/tesseract/worker.min.js',
    corePath: '/tesseract-core',
    langPath: '/tessdata',
    logger: (message) => {
      const current = activePage;
      if (current) onProgress?.({ pageId: current.id, pageIndex: current.index, pageCount: pages.length, pageProgress: message.progress ?? 0, totalProgress: (current.index + (message.progress ?? 0)) / pages.length, status: message.status });
    },
  });
  const results: OcrPageResult[] = [];
  try {
    for (const [index, page] of pages.entries()) {
      activePage = { id: page.id, index };
      const result = await worker.recognize(page.image);
      results.push({ id: page.id, text: result.data.text, confidence: Math.round(result.data.confidence) });
      onProgress?.({ pageId: page.id, pageIndex: index + 1, pageCount: pages.length, pageProgress: 1, totalProgress: (index + 1) / pages.length, status: 'Página reconhecida' });
    }
    return results;
  } finally {
    await worker.terminate();
  }
}

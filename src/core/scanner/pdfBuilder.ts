import { PDFDocument } from 'pdf-lib';

export interface PdfPageInput { blob: Blob; name?: string }

export async function buildScannedPdf(pages: readonly PdfPageInput[]): Promise<Blob> {
  if (!pages.length) throw new Error('Adicione ao menos uma página para gerar o PDF.');
  const pdf = await PDFDocument.create();
  for (const page of pages) {
    const bytes = new Uint8Array(await page.blob.arrayBuffer());
    let image;
    if (page.blob.type === 'image/png') image = await pdf.embedPng(bytes);
    else if (page.blob.type === 'image/jpeg' || page.blob.type === 'image/jpg') image = await pdf.embedJpg(bytes);
    else {
      const bitmap = await createImageBitmap(page.blob);
      const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      if (!context) { bitmap.close(); throw new Error(`Canvas não está disponível para a página ${page.name ?? ''}.`); }
      context.drawImage(bitmap, 0, 0); bitmap.close();
      const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Falha ao converter página para PDF.')), 'image/png'));
      image = await pdf.embedPng(new Uint8Array(await png.arrayBuffer()));
    }
    // 0.75 point per source pixel retains detail without resampling the scan.
    const output = pdf.addPage([image.width * 0.75, image.height * 0.75]);
    output.drawImage(image, { x: 0, y: 0, width: output.getWidth(), height: output.getHeight() });
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

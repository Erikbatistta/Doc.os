export async function exportRenderedDocumentPdf(container: HTMLElement, fileName: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const pages = [...container.querySelectorAll<HTMLElement>('.docx-preview-body .docx')];
  if (pages.length === 0) throw new Error('A pré-visualização ainda não contém páginas para exportar.');
  await document.fonts?.ready;
  await Promise.all([...container.querySelectorAll('img')].map((image) => image.decode().catch(() => undefined)));

  let pdf: InstanceType<typeof jsPDF> | null = null;
  for (const [index, page] of pages.entries()) {
    const rect = page.getBoundingClientRect();
    const width = Math.max(rect.width, page.scrollWidth);
    const height = Math.max(rect.height, page.scrollHeight);
    if (width <= 0 || height <= 0) throw new Error(`A página ${index + 1} não possui dimensões renderizadas.`);
    const canvas = await html2canvas(page, {
      scale: 2,
      useCORS: false,
      backgroundColor: '#ffffff',
      logging: false,
      windowWidth: Math.max(window.innerWidth, Math.ceil(width)),
      windowHeight: Math.max(window.innerHeight, Math.ceil(height)),
      onclone: (clonedDocument) => {
        clonedDocument.querySelectorAll<HTMLElement>('.docx-preview-scroll').forEach((scrollContainer) => {
          scrollContainer.style.setProperty('overflow', 'visible', 'important');
          scrollContainer.style.setProperty('max-height', 'none', 'important');
          scrollContainer.style.setProperty('height', 'auto', 'important');
        });
      },
    });
    const image = canvas.toDataURL('image/jpeg', 0.94);
    const pageWidthPt = width * 0.75;
    const pageHeightPt = height * 0.75;
    if (index === 0) pdf = new jsPDF({ orientation: pageWidthPt > pageHeightPt ? 'landscape' : 'portrait', unit: 'pt', format: [pageWidthPt, pageHeightPt], compress: true });
    else pdf?.addPage([pageWidthPt, pageHeightPt], pageWidthPt > pageHeightPt ? 'landscape' : 'portrait');
    pdf?.addImage(image, 'JPEG', 0, 0, pageWidthPt, pageHeightPt, undefined, 'FAST');
    canvas.width = 1;
    canvas.height = 1;
  }
  if (!pdf) throw new Error('Nenhuma página renderizada foi adicionada ao PDF.');
  pdf.save(fileName);
}

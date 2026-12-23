export async function exportRenderedDocumentPdf(container: HTMLElement, fileName: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const pages = [...container.querySelectorAll<HTMLElement>('.docx')];
  if (pages.length === 0) throw new Error('A pré-visualização ainda não contém páginas para exportar.');
  let pdf: InstanceType<typeof jsPDF> | null = null;
  for (const [index, page] of pages.entries()) {
    const canvas = await html2canvas(page, { scale: 2, useCORS: false, backgroundColor: '#ffffff', logging: false });
    const image = canvas.toDataURL('image/jpeg', 0.94);
    const width = page.getBoundingClientRect().width * 0.75;
    const height = page.getBoundingClientRect().height * 0.75;
    if (index === 0) pdf = new jsPDF({ orientation: width > height ? 'landscape' : 'portrait', unit: 'pt', format: [width, height], compress: true });
    else pdf?.addPage([width, height], width > height ? 'landscape' : 'portrait');
    pdf?.addImage(image, 'JPEG', 0, 0, width, height, undefined, 'FAST');
    canvas.width = 1;
    canvas.height = 1;
  }
  pdf?.save(fileName);
}

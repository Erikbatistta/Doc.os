import { AppSelect } from '../components/AppSelect';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowDown, ArrowUp, Camera, CheckCircle2, Download, FileText, LoaderCircle, RotateCw, ScanLine, Trash2, Upload } from 'lucide-react';
import { Header } from '../components/layout/Header';
import { historyStorage } from '../core/storage/historyStorage';
import { checkPageIntegrity } from '../core/scanner/integrityChecker';
import { CropRect, DocumentFilter, ImageMetrics, ProcessedImage, processImage, rotateRight } from '../core/scanner/imageProcessor';
import { buildScannedPdf } from '../core/scanner/pdfBuilder';
import { extractPortugueseText, OcrProgress } from '../core/scanner/ocrEngine';

interface ScanPage { id: string; name: string; original: Blob; rotation: 0 | 90 | 180 | 270; filter: DocumentFilter; crop: CropRect; processed: Blob; metrics: ImageMetrics; text: string; confidence?: number }
const FILTERS: Array<{ value: DocumentFilter; label: string }> = [{ value: 'original', label: 'Original' }, { value: 'contrast', label: 'Alto Contraste' }, { value: 'clean_bw', label: 'Documento P&B (Limpo)' }];
function makeId(): string { return globalThis.crypto?.randomUUID?.() ?? `scan-${Date.now()}-${Math.random().toString(16).slice(2)}`; }

export function Scanner({ onUseText }: { onUseText: (file: File) => void }) {
  const [pages, setPages] = useState<ScanPage[]>([]);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState('');
  const [ocrProgress, setOcrProgress] = useState<OcrProgress | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('digitalizacao');
  const [error, setError] = useState('');
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const captureFallbackRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (videoRef.current && cameraStream) videoRef.current.srcObject = cameraStream;
  }, [cameraStream]);
  useEffect(() => () => { cameraStream?.getTracks().forEach((track) => track.stop()); }, [cameraStream]);

  const integrity = useMemo(() => checkPageIntegrity(pages.map((page) => ({ id: page.id, visualHash: page.metrics.visualHash, histogram: page.metrics.histogram, contrast: page.metrics.contrast, edgeEnergy: page.metrics.edgeEnergy, ocrText: page.text, ocrConfidence: page.confidence }))), [pages]);

  async function makePage(file: File | Blob, name: string): Promise<ScanPage> {
    const processed: ProcessedImage = await processImage(file);
    return { id: makeId(), name, original: file, rotation: 0, filter: 'original', crop: { x: 0, y: 0, width: 1, height: 1 }, processed: processed.blob, metrics: processed.metrics, text: '' };
  }
  async function addFiles(files: FileList | File[]) {
    setError('');
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) { setError(`${file.name}: formato de imagem não suportado.`); continue; }
      try { const page = await makePage(file, file.name); setPages((current) => [...current, page]); }
      catch (cause) { setError(cause instanceof Error ? cause.message : `Falha ao ler ${file.name}.`); }
    }
  }
  async function updatePage(id: string, changes: Partial<Pick<ScanPage, 'rotation' | 'filter' | 'crop'>>) {
    const current = pages.find((page) => page.id === id);
    if (!current) return;
    const nextState = { ...current, ...changes };
    try {
      const result = await processImage(current.original, { rotation: nextState.rotation, filter: nextState.filter, crop: nextState.crop });
      setPages((all) => all.map((page) => page.id === id ? { ...nextState, processed: result.blob, metrics: result.metrics } : page));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao ajustar a página.'); }
  }
  function reorder(id: string, offset: -1 | 1) {
    setPages((current) => { const index = current.findIndex((page) => page.id === id); const target = index + offset; if (index < 0 || target < 0 || target >= current.length) return current; const next = [...current]; [next[index], next[target]] = [next[target]!, next[index]!]; return next; });
  }
  async function openCamera() {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) { captureFallbackRef.current?.click(); return; }
    try { setCameraStream(await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })); }
    catch { setCameraError('A câmera não foi liberada ou não está disponível. Use o seletor de imagem do dispositivo.'); captureFallbackRef.current?.click(); }
  }
  function stopCamera() { cameraStream?.getTracks().forEach((track) => track.stop()); setCameraStream(null); }
  async function captureFrame() {
    const video = videoRef.current;
    if (!video?.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas'); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) { setError('Canvas 2D não está disponível.'); return; }
    context.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    if (blob) { const page = await makePage(blob, `camera_${pages.length + 1}.jpg`); setPages((current) => [...current, page]); }
  }
  function replacePage() {
    const id = replaceId;
    const file = replaceRef.current?.files?.[0];
    if (!id || !file) return;
    void makePage(file, file.name).then((page) => setPages((current) => current.map((item) => item.id === id ? page : item))).catch((cause) => setError(cause instanceof Error ? cause.message : 'Falha ao substituir a página.'));
    setReplaceId(null);
  }
  async function exportPdf() {
    if (!pages.length) return;
    setPdfBusy(true); setError('');
    try {
      const blob = await buildScannedPdf(pages.map((page) => ({ blob: page.processed, name: page.name })));
      const name = `${fileName.trim() || 'digitalizacao'}.pdf`;
      const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      const entry = historyStorage.record({ spreadsheetName: 'Digitalizador', templateName: name, totalFilled: 0, totalPending: 0, formatExported: 'Pendente' });
      historyStorage.updateFormat(entry.id, 'PDF');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao montar o PDF multipágina.'); }
    finally { setPdfBusy(false); }
  }
  async function runOcr() {
    if (!pages.length) return;
    setOcrBusy(true); setError(''); setText('');
    try {
      const results = await extractPortugueseText(pages.map((page) => ({ id: page.id, image: page.processed })), setOcrProgress);
      const byId = new Map(results.map((item) => [item.id, item]));
      const updated = pages.map((page) => ({ ...page, text: byId.get(page.id)?.text ?? '', confidence: byId.get(page.id)?.confidence }));
      setPages(updated);
      setText(updated.map((page, index) => `--- Página ${index + 1} (${page.name}) · confiança ${page.confidence ?? 0}% ---\n${page.text}`).join('\n\n'));
    } catch (cause) { setError(cause instanceof Error ? `Falha no OCR local. Confirme os assets locais do idioma por. ${cause.message}` : 'Falha no OCR local.'); }
    finally { setOcrBusy(false); }
  }
  function downloadText() {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${fileName.trim() || 'digitalizacao'}_OCR.txt`; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    try { historyStorage.record({ spreadsheetName: 'Digitalizador', templateName: link.download, totalFilled: 0, totalPending: pages.filter((page) => (page.confidence ?? 0) < 45 || page.text.trim().length < 24).length, formatExported: 'TXT' }); } catch { setError('O TXT foi baixado, mas o navegador não salvou o metadado no histórico.'); }
  }
  function useTextAsSource() {
    const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const csv = `Texto extraido\r\n${quote(text)}`;
    onUseText(new File([csv], `${fileName.trim() || 'digitalizacao'}_OCR.csv`, { type: 'text/csv;charset=utf-8' }));
  }

  return <><Header title="Digitalizador" description="Capture e organize páginas no dispositivo. PDF visual e OCR são saídas distintas e revisáveis." />
    <section className="scanner-section"><div className="scanner-heading"><div><div className="eyebrow cyan">CAPTURA LOCAL</div><h3>Digitalização Fiel (PDF visual)</h3><p>O PDF preserva as imagens processadas na ordem exibida. Não aplica OCR nem altera o texto da página.</p></div><div className="scanner-controls"><button className="secondary-button" onClick={() => void openCamera()}><Camera size={15} />Abrir Câmera</button><button className="secondary-button" onClick={() => importRef.current?.click()}><Upload size={15} />Importar Imagens</button><input ref={importRef} hidden multiple type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files && void addFiles(e.target.files)} /><input ref={captureFallbackRef} hidden multiple type="file" accept="image/*" capture="environment" onChange={(e) => e.target.files && void addFiles(e.target.files)} /></div></div>
      {cameraStream && <div className="scanner-camera"><video ref={videoRef} autoPlay playsInline muted /><div><button className="primary-button" onClick={() => void captureFrame()}><Camera size={15} />Capturar Página</button><button className="secondary-button" onClick={stopCamera}>Fechar Câmera</button></div></div>}{cameraError && <p className="scanner-muted">{cameraError}</p>}
      {pages.length > 0 && <><div className="scanner-page-grid">{pages.map((page, index) => <article className="scanner-page" key={page.id}><PageThumbnail blob={page.processed} alt={`Página ${index + 1}: ${page.name}`} /><div className="scanner-page-title"><strong>{index + 1}. {page.name}</strong><small>{page.metrics.width}×{page.metrics.height} · contraste {page.metrics.contrast}</small></div><div className="scanner-page-actions"><button aria-label="Mover para cima" disabled={index === 0} onClick={() => reorder(page.id, -1)}><ArrowUp size={14} /></button><button aria-label="Mover para baixo" disabled={index === pages.length - 1} onClick={() => reorder(page.id, 1)}><ArrowDown size={14} /></button><button aria-label="Girar 90 graus" onClick={() => void updatePage(page.id, { rotation: rotateRight(page.rotation) })}><RotateCw size={14} /></button><button aria-label="Substituir página" onClick={() => { setReplaceId(page.id); replaceRef.current?.click(); }}><Upload size={14} /></button><button aria-label="Excluir página" onClick={() => setPages((current) => current.filter((item) => item.id !== page.id))}><Trash2 size={14} /></button></div><label className="scanner-filter">Filtro<AppSelect value={page.filter} onChange={(e) => void updatePage(page.id, { filter: e.target.value as DocumentFilter })}>{FILTERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</AppSelect></label><button className="scanner-quick-crop" onClick={() => void updatePage(page.id, { crop: { x: 0.02, y: 0.02, width: 0.96, height: 0.96 } })}>Ajuste rapido do enquadramento</button><div className="scanner-crop-controls"><label className="scanner-filter">Area X<input type="range" min="0" max="30" value={Math.round(page.crop.x * 100)} onChange={(e) => { const x = Number(e.target.value) / 100; void updatePage(page.id, { crop: { ...page.crop, x, width: Math.max(0.5, Math.min(page.crop.width, 1 - x)) } }); }} /></label><label className="scanner-filter">Area Y<input type="range" min="0" max="30" value={Math.round(page.crop.y * 100)} onChange={(e) => { const y = Number(e.target.value) / 100; void updatePage(page.id, { crop: { ...page.crop, y, height: Math.max(0.5, Math.min(page.crop.height, 1 - y)) } }); }} /></label><label className="scanner-filter">Largura<input type="range" min="50" max={Math.round((1 - page.crop.x) * 100)} value={Math.round(page.crop.width * 100)} onChange={(e) => void updatePage(page.id, { crop: { ...page.crop, width: Number(e.target.value) / 100 } })} /></label><label className="scanner-filter">Altura<input type="range" min="50" max={Math.round((1 - page.crop.y) * 100)} value={Math.round(page.crop.height * 100)} onChange={(e) => void updatePage(page.id, { crop: { ...page.crop, height: Number(e.target.value) / 100 } })} /></label></div></article>)}</div><input ref={replaceRef} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={replacePage} /><div className="scanner-export"><label>Nome do arquivo<input value={fileName} onChange={(e) => setFileName(e.target.value)} /></label><button className="primary-button" disabled={pdfBusy} onClick={() => void exportPdf()}>{pdfBusy ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />}Gerar e Baixar PDF Multipágina</button></div></>}
      {!pages.length && <div className="scanner-empty"><ScanLine size={25} /><span>Capture uma página ou importe imagens JPG, PNG e WEBP.</span></div>}
    </section>
    <section className="scanner-section"><div className="scanner-heading"><div><div className="eyebrow cyan">VERIFICAÇÃO DETERMINÍSTICA</div><h3>Verificação de Integridade</h3><p>Alertas são indícios calculados a partir de assinaturas visuais e do texto OCR; não afirmam que haja erro documental.</p></div><span className="scanner-count">{integrity.alerts.length} alerta(s)</span></div>{integrity.alerts.length ? <div className="scanner-alerts">{integrity.alerts.map((alert, index) => <div key={`${alert.code}-${index}`}><AlertCircle size={15} /><span>{alert.message}</span></div>)}</div> : <p className="scanner-muted">Nenhum indício detectado nas páginas atuais.</p>}{integrity.pageNumbers.length > 0 && <p className="scanner-muted">Numeração lida: {integrity.pageNumbers.map((item) => `${item.current}${item.total ? ` de ${item.total}` : ''}`).join(' · ')}</p>}</section>
    <section className="scanner-section"><div className="scanner-heading"><div><div className="eyebrow cyan">EXTRAÇÃO DE TEXTO (OCR REVISÁVEL)</div><h3>OCR local em português</h3><p>O OCR estima caracteres a partir da imagem. Revise e corrija o texto antes de reutilizá-lo; a extração não é uma cópia fiel do PDF.</p></div><button className="secondary-button" disabled={!pages.length || ocrBusy} onClick={() => void runOcr()}>{ocrBusy ? <LoaderCircle className="spin" size={15} /> : <FileText size={15} />}Extrair Texto (OCR Offline)</button></div>
      {ocrBusy && ocrProgress && <div className="scanner-progress"><progress max={1} value={ocrProgress.totalProgress} /><span>Página {Math.min(ocrProgress.pageIndex + 1, ocrProgress.pageCount)} de {ocrProgress.pageCount} · {ocrProgress.status} · {Math.round(ocrProgress.totalProgress * 100)}%</span></div>}{text && <><textarea className="scanner-text" aria-label="Texto OCR para revisão" value={text} onChange={(e) => setText(e.target.value)} /><div className="scanner-export"><button className="secondary-button" onClick={downloadText}><Download size={14} />Baixar TXT</button><button className="primary-button" onClick={useTextAsSource}><CheckCircle2 size={14} />Usar Texto Extraído como Fonte de Dados</button></div></>}</section>
    {error && <div className="error-box"><AlertCircle size={16} />{error}</div>}<div className="privacy-note"><LockKeyholeIcon /><span>Captura, processamento de imagem, PDF e OCR executados localmente. O OCR usa assets locais e não envia páginas para serviços externos.</span></div>
  </>;
}

function LockKeyholeIcon() { return <ScanLine size={15} />; }
function PageThumbnail({ blob, alt }: { blob: Blob; alt: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => { const next = URL.createObjectURL(blob); setUrl(next); return () => URL.revokeObjectURL(next); }, [blob]);
  return <img src={url} alt={alt} />;
}

export type DocumentFilter = 'original' | 'contrast' | 'clean_bw';
export interface CropRect { x: number; y: number; width: number; height: number }
export interface ImageMetrics { contrast: number; edgeEnergy: number; visualHash: string; histogram: number[]; width: number; height: number }
export interface ProcessImageOptions { rotation?: 0 | 90 | 180 | 270; crop?: CropRect | null; filter?: DocumentFilter }
export interface ProcessedImage { blob: Blob; metrics: ImageMetrics }

function canvasBlob(canvas: HTMLCanvasElement, type = 'image/jpeg'): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Não foi possível codificar a página processada.')), type, 0.95));
}

function grayHistogram(pixels: Uint8ClampedArray): number[] {
  const bins = Array(16).fill(0) as number[];
  for (let index = 0; index < pixels.length; index += 4) {
    const gray = Math.round((pixels[index]! * 0.299 + pixels[index + 1]! * 0.587 + pixels[index + 2]! * 0.114));
    bins[Math.min(15, gray >> 4)]! += 1;
  }
  const total = pixels.length / 4 || 1;
  return bins.map((count) => Math.round(count / total * 1000) / 1000);
}

function visualMetrics(context: CanvasRenderingContext2D, width: number, height: number): Pick<ImageMetrics, 'contrast' | 'edgeEnergy' | 'visualHash' | 'histogram'> {
  const image = context.getImageData(0, 0, width, height);
  const hist = grayHistogram(image.data);
  const mean = hist.reduce((sum, count, index) => sum + count * (index * 16 + 8), 0);
  const variance = hist.reduce((sum, count, index) => sum + count * ((index * 16 + 8 - mean) ** 2), 0);
  const contrast = Math.sqrt(variance);
  const grayAt = (x: number, y: number) => {
    const offset = (Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4;
    return image.data[offset]! * 0.299 + image.data[offset + 1]! * 0.587 + image.data[offset + 2]! * 0.114;
  };
  let edge = 0; let edges = 0;
  for (let y = 1; y < height - 1; y += 2) for (let x = 1; x < width - 1; x += 2) {
    edge += Math.abs(grayAt(x - 1, y) + grayAt(x + 1, y) + grayAt(x, y - 1) + grayAt(x, y + 1) - 4 * grayAt(x, y)); edges += 1;
  }
  const hashCanvas = document.createElement('canvas'); hashCanvas.width = 9; hashCanvas.height = 8;
  const hashContext = hashCanvas.getContext('2d', { willReadFrequently: true })!;
  hashContext.drawImage(context.canvas, 0, 0, width, height, 0, 0, 9, 8);
  const hashPixels = hashContext.getImageData(0, 0, 9, 8).data;
  let hash = '';
  for (let row = 0; row < 8; row += 1) {
    let nibble = 0;
    for (let column = 0; column < 8; column += 1) {
      const left = (row * 9 + column) * 4; const right = left + 4;
      const l = hashPixels[left]! * 0.299 + hashPixels[left + 1]! * 0.587 + hashPixels[left + 2]! * 0.114;
      const r = hashPixels[right]! * 0.299 + hashPixels[right + 1]! * 0.587 + hashPixels[right + 2]! * 0.114;
      nibble = (nibble << 1) | (l > r ? 1 : 0);
      if (column % 4 === 3) { hash += nibble.toString(16); nibble = 0; }
    }
  }
  return { contrast: Math.round(contrast), edgeEnergy: Math.round(edge / (edges || 1)), visualHash: hash, histogram: hist };
}

export async function processImage(source: Blob, options: ProcessImageOptions = {}): Promise<ProcessedImage> {
  const bitmap = await createImageBitmap(source);
  const rotation = options.rotation ?? 0;
  const crop = options.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const sourceX = Math.round(crop.x * bitmap.width); const sourceY = Math.round(crop.y * bitmap.height);
  const sourceWidth = Math.max(1, Math.round(crop.width * bitmap.width)); const sourceHeight = Math.max(1, Math.round(crop.height * bitmap.height));
  const sideways = rotation === 90 || rotation === 270;
  const canvas = document.createElement('canvas'); canvas.width = sideways ? sourceHeight : sourceWidth; canvas.height = sideways ? sourceWidth : sourceHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) { bitmap.close(); throw new Error('Canvas 2D não está disponível neste navegador.'); }
  context.translate(canvas.width / 2, canvas.height / 2); context.rotate(rotation * Math.PI / 180);
  context.drawImage(bitmap, sourceX, sourceY, sourceWidth, sourceHeight, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight);
  bitmap.close();
  if ((options.filter ?? 'original') !== 'original') {
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    const clean = options.filter === 'clean_bw';
    for (let index = 0; index < frame.data.length; index += 4) {
      let value = frame.data[index]! * 0.299 + frame.data[index + 1]! * 0.587 + frame.data[index + 2]! * 0.114;
      if (clean) value = value > 178 ? 255 : value < 78 ? 0 : Math.max(0, Math.min(255, (value - 128) * 1.7 + 128));
      else value = Math.max(0, Math.min(255, (value - 128) * 1.55 + 128));
      frame.data[index] = value; frame.data[index + 1] = value; frame.data[index + 2] = value;
    }
    context.putImageData(frame, 0, 0);
  }
  const metrics = visualMetrics(context, canvas.width, canvas.height);
  return { blob: await canvasBlob(canvas), metrics: { ...metrics, width: canvas.width, height: canvas.height } };
}

export function rotateRight(rotation: 0 | 90 | 180 | 270): 0 | 90 | 180 | 270 { return ((rotation + 90) % 360) as 0 | 90 | 180 | 270; }

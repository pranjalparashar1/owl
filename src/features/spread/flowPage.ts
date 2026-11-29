import type { PDFPageProxy } from '../../lib/pdfjs';
import { analyse, readPage, type PageFlow } from './extract';
import { scanInfo } from './scan';

/** A page's book blocks (in a render worker, or on the main thread without one). A page with
 * no text layer gets its content box and cut lines instead, from a small render. */
export async function flowOf(p: PDFPageProxy): Promise<PageFlow> {
  const input = await readPage(p);
  const flow = analyse(input);
  flow.width = input.width;
  flow.height = input.height;
  if (flow.scanned) {
    const w = 360;
    const viewport = p.getViewport({ scale: w / input.width });
    const h = Math.round(viewport.height);
    const canvas: OffscreenCanvas | HTMLCanvasElement =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(w, h)
        : Object.assign(document.createElement('canvas'), { width: w, height: h });
    await p.render({ canvas: canvas as HTMLCanvasElement, viewport, background: '#ffffff' }).promise;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (ctx) flow.scan = scanInfo(ctx.getImageData(0, 0, w, h).data, w, h);
    canvas.width = 0;
  }
  return flow;
}

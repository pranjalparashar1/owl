/// <reference lib="webworker" />
/**
 * 2.0: draws PDF pages off the main thread. Each worker holds its own pdf.js document (parsed
 * here, in the same thread: pdf.js's "fake worker"), draws into an OffscreenCanvas and hands
 * the bitmap back (transferred, no copy). Fonts are drawn as paths (`disableFontFace`: a worker
 * has no document to load font faces into), which at 2–3× DPR looks the same.
 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
// Sets globalThis.pdfjsWorker, so pdf.js parses in this thread instead of spawning another worker.
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { isInverted, tintCanvas } from '../lib/tint';
import { pageImageMatrices, toCanvasSpace } from '../lib/pageImages';
import type { PDFPageProxy } from '../lib/pdfjs';
import { flowOf } from '../features/spread/flowPage';
import type { PageFlow } from '../features/spread/extract';
import { setBookWords, type BookWords } from '../features/spread/vocab';
import type { ReaderTheme } from '../types';

(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfWorker;

class OffscreenCanvasFactory {
  create(width: number, height: number) {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext('2d', { willReadFrequently: false }) };
  }
  reset(cc: { canvas: OffscreenCanvas }, width: number, height: number) {
    cc.canvas.width = width;
    cc.canvas.height = height;
  }
  destroy(cc: { canvas: OffscreenCanvas | null; context: unknown }) {
    if (cc.canvas) {
      cc.canvas.width = 0;
      cc.canvas.height = 0;
    }
    cc.canvas = null;
    cc.context = null;
  }
}
class NoFilterFactory {
  addFilter() {
    return 'none';
  }
  addHCMFilter() {
    return 'none';
  }
  addAlphaFilter() {
    return 'none';
  }
  addLuminosityFilter() {
    return 'none';
  }
  addHighlightHCMFilter() {
    return 'none';
  }
  destroy() {}
}

export type RenderRequest = {
  type: 'render';
  id: number;
  page: number;
  scale: number;
  /** Device px per CSS px. */
  ratio: number;
  theme: ReaderTheme;
  /** Optional crop in page CSS px (x, y) and canvas px (w, h). */
  crop?: { x: number; y: number; w: number; h: number };
  /** Draw the page this many px wide instead (previews, thumbs); `scale`/`ratio` are ignored. */
  width?: number;
};
/** 2.1: a page's text rebuilt as book blocks for Spread mode (see features/spread). */
export type FlowRequest = { type: 'flow'; id: number; page: number };
export type WorkerIn =
  | { type: 'open'; data: ArrayBuffer; sizesFrom?: number }
  | RenderRequest
  | FlowRequest
  | { type: 'cancel'; id: number }
  /** 2.1.2.3: the book's words, for Spread's line-end hyphens (see features/spread/vocab) */
  | { type: 'words'; words: BookWords | null };
export type WorkerOut =
  | { type: 'opened'; pages: number }
  /** Page sizes at scale 1, nearest `sizesFrom` first, in batches: [page, w, h, page, w, h…]. */
  | { type: 'sizes'; list: number[] }
  | { type: 'rendered'; id: number; bitmap: ImageBitmap; ms: number }
  | { type: 'flowed'; id: number; flow: PageFlow }
  | { type: 'failed'; id: number; error: string };

let doc: pdfjs.PDFDocumentProxy | null = null;

async function sendSizes(d: pdfjs.PDFDocumentProxy, from: number) {
  const order: number[] = [];
  for (let k = 0; order.length < d.numPages; k++)
    for (const n of k ? [from + k, from - k] : [from]) if (n >= 1 && n <= d.numPages) order.push(n);
  let list: number[] = [];
  for (const n of order) {
    const v = (await d.getPage(n)).getViewport({ scale: 1 });
    list.push(n, v.width, v.height);
    if (list.length >= 3 * 40) {
      post({ type: 'sizes', list });
      list = [];
    }
  }
  if (list.length) post({ type: 'sizes', list });
}

/** The page drawn (or its crop) with the theme baked in, as a bitmap. */
async function draw(p: PDFPageProxy, m: RenderRequest): Promise<ImageBitmap> {
  const viewport = m.width
    ? p.getViewport({ scale: m.width / p.getViewport({ scale: 1 }).width })
    : p.getViewport({ scale: m.scale });
  const r = m.width ? 1 : m.ratio;
  const w = m.crop ? m.crop.w : m.width ? Math.round(viewport.width) : Math.floor(viewport.width * r);
  const h = m.crop ? m.crop.h : m.width ? Math.round(viewport.height) : Math.floor(viewport.height * r);
  let canvas = new OffscreenCanvas(w, h);
  const dx = m.crop ? -m.crop.x * r : 0;
  const dy = m.crop ? -m.crop.y * r : 0;
  const task = p.render({
    canvas: canvas as unknown as HTMLCanvasElement,
    viewport,
    transform: [r, 0, 0, r, dx, dy],
    background: '#ffffff',
  });
  tasks.set(m.id, task);
  await task.promise;
  tasks.delete(m.id);
  if (cancelled.delete(m.id)) throw new Error('cancelled');
  const imgs = isInverted(m.theme) ? toCanvasSpace(await pageImageMatrices(p, task), viewport.transform, r, dx, dy) : [];
  canvas = tintCanvas(canvas, m.theme, imgs);
  return canvas.transferToImageBitmap();
}
const tasks = new Map<number, { cancel(): void }>();
const cancelled = new Set<number>();
const post = (m: WorkerOut, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.type === 'open') {
    try {
      doc = await pdfjs.getDocument({
        data: new Uint8Array(m.data),
        disableFontFace: true,
        isEvalSupported: false,
        CanvasFactory: OffscreenCanvasFactory,
        FilterFactory: NoFilterFactory,
        ownerDocument: undefined,
      } as Parameters<typeof pdfjs.getDocument>[0]).promise;
    } catch (err) {
      return post({ type: 'failed', id: -1, error: String(err) });
    }
    post({ type: 'opened', pages: doc.numPages });
    if (m.sizesFrom) void sendSizes(doc, m.sizesFrom);
    return;
  }
  if (m.type === 'cancel') {
    cancelled.add(m.id);
    tasks.get(m.id)?.cancel();
    return;
  }
  if (m.type === 'words') return void setBookWords(m.words);
  if (m.type === 'flow') {
    try {
      if (!doc) throw new Error('no document');
      const flow = await flowOf(await doc.getPage(m.page));
      post({ type: 'flowed', id: m.id, flow });
    } catch (err) {
      post({ type: 'failed', id: m.id, error: String(err) });
    }
    return;
  }
  if (m.type === 'render') {
    const t0 = performance.now();
    try {
      if (!doc) throw new Error('no document');
      if (cancelled.delete(m.id)) throw new Error('cancelled');
      const p = await doc.getPage(m.page);
      const bitmap = await draw(p, m);
      post({ type: 'rendered', id: m.id, bitmap, ms: performance.now() - t0 }, [bitmap]);
    } catch (err) {
      tasks.delete(m.id);
      cancelled.delete(m.id);
      post({ type: 'failed', id: m.id, error: String(err) });
    }
  }
};

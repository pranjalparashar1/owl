/**
 * 2.0: page drawing off the main thread. A couple of workers each hold their own copy of the
 * book (see pageRenderer.worker.ts) and draw pages into bitmaps, nearest the reader first. The
 * main thread only puts finished bitmaps on screen, so pages can be drawn while the reader
 * scrolls. If the browser can't (no module workers or OffscreenCanvas, or the first test draw
 * fails) `open` returns null and the reader draws on the main thread as before.
 */
import type { ReaderTheme } from '../types';
import type { RenderRequest, WorkerIn, WorkerOut } from '../workers/pageRenderer.worker';
import type { PageFlow } from '../features/spread/extract';

export type PoolJob = Omit<RenderRequest, 'type' | 'id'> & { bias: number };
export type PoolHandle = { promise: Promise<ImageBitmap | null>; cancel(): void };

type Queued =
  | { id: number; job: PoolJob; resolve: (b: ImageBitmap | null) => void; flow?: undefined }
  | { id: number; job: { page: number; bias: number }; resolve: (f: PageFlow | null) => void; flow: true };
type Slot = { worker: Worker; busy: Queued | null };

const OPEN_TIMEOUT_MS = 10_000;

export class RenderPool {
  /** The reader's page and direction: of the queued jobs, the nearest (ahead first) goes next. */
  ranker: { current: number; dir: number } = { current: 1, dir: 1 };
  onBroken: (() => void) | null = null;
  private slots: Slot[];
  private queue: Queued[] = [];
  private seq = 0;
  private dead = false;

  private constructor(workers: Worker[]) {
    this.slots = workers.map((worker) => ({ worker, busy: null }));
    for (const s of this.slots) {
      s.worker.onmessage = (e: MessageEvent<WorkerOut>) => this.onMessage(s, e.data);
      s.worker.onerror = () => this.fail();
    }
  }

  static supported() {
    return (
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      'transferToImageBitmap' in OffscreenCanvas.prototype
    );
  }

  /** Opens the book in `count` workers. `onSizes` gets every page's size (scale 1) from the first
   * worker, nearest `sizesFrom` first, while the others are free to draw. */
  static async open(
    data: ArrayBuffer,
    count: number,
    sizesFrom: number,
    onSizes: (list: number[]) => void,
  ): Promise<RenderPool | null> {
    if (!RenderPool.supported()) return null;
    const workers: Worker[] = [];
    try {
      for (let i = 0; i < count; i++)
        workers.push(new Worker(new URL('../workers/pageRenderer.worker.ts', import.meta.url), { type: 'module' }));
      const opened = workers.map(
        (w, i) =>
          new Promise<void>((resolve, reject) => {
            w.onmessage = (e: MessageEvent<WorkerOut>) => {
              if (e.data.type === 'opened') resolve();
              else if (e.data.type === 'failed') reject(new Error(e.data.error));
            };
            w.onerror = (e) => reject(e);
            const copy = data.slice(0);
            const msg: WorkerIn = { type: 'open', data: copy, sizesFrom: i === 0 ? sizesFrom : undefined };
            w.postMessage(msg, [copy]);
          }),
      );
      await withTimeout(Promise.all(opened), OPEN_TIMEOUT_MS);
      const pool = new RenderPool(workers);
      pool.onSizes = onSizes;
      // one tiny draw proves the whole path (fonts as paths, OffscreenCanvas, bitmap transfer)
      const probe = await withTimeout(
        pool.render({ page: 1, scale: 1, ratio: 1, width: 24, theme: 'light' as ReaderTheme, bias: -1e9 }).promise,
        OPEN_TIMEOUT_MS,
      );
      if (!probe) throw new Error('test draw failed');
      probe.close();
      return pool;
    } catch (err) {
      console.warn('Owl: drawing on the main thread', err);
      for (const w of workers) w.terminate();
      return null;
    }
  }

  private onSizes: ((list: number[]) => void) | null = null;

  get broken() {
    return this.dead;
  }

  render(job: PoolJob): PoolHandle {
    let q: Queued | null = null;
    const promise = new Promise<ImageBitmap | null>((resolve) => {
      if (this.dead) return resolve(null);
      q = { id: ++this.seq, job, resolve };
      this.queue.push(q);
    });
    this.pump();
    return {
      promise,
      cancel: () => {
        if (!q) return;
        const i = this.queue.indexOf(q);
        if (i >= 0) {
          this.queue.splice(i, 1);
          q.resolve(null);
          return;
        }
        const s = this.slots.find((s) => s.busy === q);
        if (s) s.worker.postMessage({ type: 'cancel', id: q.id } satisfies WorkerIn);
      },
    };
  }

  /** 2.1: a page's text as book blocks for Spread mode (queued with the draws, nearest first). */
  flow(page: number, bias: number): Promise<PageFlow | null> {
    return new Promise<PageFlow | null>((resolve) => {
      if (this.dead) return resolve(null);
      this.queue.push({ id: ++this.seq, job: { page, bias }, resolve, flow: true });
      this.pump();
    });
  }

  /** 2.1.2.3: a message for every worker (the book's words for Spread). */
  broadcast(m: WorkerIn) {
    for (const s of this.slots) s.worker.postMessage(m);
  }

  destroy() {
    this.dead = true;
    for (const s of this.slots) {
      s.worker.terminate();
      s.busy?.resolve(null);
      s.busy = null;
    }
    for (const q of this.queue) q.resolve(null);
    this.queue = [];
  }

  private pump() {
    for (const s of this.slots) {
      if (s.busy || !this.queue.length) continue;
      let best = 0;
      let bestCost = Infinity;
      for (let i = 0; i < this.queue.length; i++) {
        const { page, bias } = this.queue[i].job;
        const d = page - this.ranker.current;
        const cost = Math.abs(d) + bias + (d * this.ranker.dir < 0 ? 0.25 : 0);
        if (cost < bestCost) [best, bestCost] = [i, cost];
      }
      const q = this.queue.splice(best, 1)[0];
      s.busy = q;
      if (q.flow) {
        s.worker.postMessage({ type: 'flow', id: q.id, page: q.job.page } satisfies WorkerIn);
        continue;
      }
      const { bias: _bias, ...rest } = q.job;
      void _bias;
      s.worker.postMessage({ type: 'render', id: q.id, ...rest } satisfies WorkerIn);
    }
  }

  private onMessage(s: Slot, m: WorkerOut) {
    if (m.type === 'sizes') return this.onSizes?.(m.list);
    if (m.type === 'opened') return;
    const q = s.busy;
    if (!q || q.id !== m.id) {
      if (m.type === 'rendered') m.bitmap.close();
      return;
    }
    s.busy = null;
    if (q.flow) q.resolve(m.type === 'flowed' ? m.flow : null);
    else q.resolve(m.type === 'rendered' ? m.bitmap : null);
    this.pump();
  }

  private fail() {
    if (this.dead) return;
    this.destroy();
    this.onBroken?.();
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

/** A canvas showing `bitmap` without copying it (the bitmap is consumed). */
export function bitmapCanvas(bitmap: ImageBitmap, className = 'pdf-canvas'): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('bitmaprenderer');
  if (ctx) ctx.transferFromImageBitmap(bitmap);
  else {
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
  }
  canvas.className = className;
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}

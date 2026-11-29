import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { pdfjs, type PDFDocumentProxy } from '../lib/pdfjs';
import { pageTextFromItems } from '../lib/terms';
import type { ReaderTheme } from '../types';
import { PAGE_BG, isInverted, tintCanvas } from '../lib/tint';
import { pageImageMatrices, toCanvasSpace } from '../lib/pageImages';
import { PreviewCache, encodeJpeg, encodePreview } from '../lib/previews';
import { getThumbs, putThumbs, type ThumbRecord } from '../db/libraryDb';
import { type OutlineItem, type ReaderHandle, type ReaderProps } from './readerTypes';
import { prefersReducedMotion } from '../hooks/useFocusTrap';
import { RenderPool, bitmapCanvas } from '../lib/renderPool';

/** Zoom is a multiplier of fit-width. The default zoom (fit text) is also the furthest out. */
const MAX_ZOOM = 4;
const MAX_OVER_DEFAULT = 2.5; // a big default (narrow text column) can still zoom this far past it
const ZOOM_STEP = 1.25;
const ZOOM_ANIM_MS = 280; // zoom buttons and the pinch's spring back, on the compositor
const PAD = 8; // breathing room around a page at fit-width (inside the safe area)
const GAP = 10; // between pages in Scroll mode (matches .pdf-scrolled .pdf-page margin)
/** First pass: fast to draw and cheap to upload to the GPU while the reader is moving. */
const FIRST_PASS_PIXELS = 2_200_000;
const FIRST_PASS_MAX_DPR = 2;
/** Detail tiles (1.8.8): once the reader settles, what's on screen (plus a margin above and
 * below) is drawn again at the screen's full resolution, lined up with its pixels. 1.8.9: they're
 * the first job after a scroll stops, so sharp text lands in one draw instead of a soft one first. */
const DETAIL_PIXELS = 5_000_000; // all tiles together; iPhone 14 at 3x: the screen ± ~0.25 screen
const DETAIL_MARGIN = 0.25; // screens above and below
const DETAIL_SIDE = 0.15; // screens left and right, when a zoomed page is wider than the screen
const SCROLL_IDLE_MS = 140;
/** Fling speed cap (1.9.2): past this, iOS momentum is stopped and Owl carries the glide on at
 * this speed, slowing the way iOS does. Ordinary flicks stay native; only the hardest ones are
 * reined in, so a fling lands on drawn pages and the reader keeps their place. */
const FLING_CAP = 7000; // px/s
const GLIDE_MIN = 60; // px/s: slower momentum is left to iOS (it's over in a moment)
const FLING_DECAY = 0.135; // speed left after 1 s, about iOS's normal deceleration (0.998/ms)
const QUIET_MS = 300; // idle time before detail tiles and page-size probing run
const PROBE_WINDOW = 20; // real page sizes are fetched for current ± this many pages
const PROBE_BATCH = 4;
/** Page canvases are kept for this many screens ahead of the reader and behind (1.9.3). */
const LIVE_AHEAD = 6;
const LIVE_BEHIND = 2;
/** With a render pool (2.0), the live range follows the scroll this often, so pages are drawn mid-fling. */
const LIVE_EVERY_MS = 100;
const POOL_SPLIT_BYTES = 60 * 1024 * 1024;
const MOUNT_AROUND = 10; // Scroll mode keeps current ± this many page boxes in the DOM
const MOUNT_LEAD = 3; // while scrolling, the mounted window is centred this many pages ahead
/** Previews: small JPEGs of each page, painted as the page box's background the moment it
 * appears, so a fling shows real (soft) pages instead of blank ones until the canvas lands. */
const PREVIEW_W = 720; // px wide: ≈ 90–150 KB as JPEG; about the page's width in CSS px × 1.5, so a stand-in
// reads as soft rather than blocky on a 3x screen (240 in 1.8.1, 320 in 1.8.9, 480 in 1.9.0)
const PREVIEW_CACHE = 120; // ≈ 11–18 MB of blobs worst case
const PREVIEW_AHEAD = 30; // idle prefetch covers this many pages in the reading direction…
const PREVIEW_BEHIND = 10; // …and this many behind (thumbs cover the rest of the book)
const PREVIEW_BATCH = 1; // per idle task, so a touch never waits long on the main thread
/** Thumbs (1.9.1): a tiny JPEG of *every* page, kept in IndexedDB per book and theme, painted
 * under the pages so no fling, however long, shows a blank page. Previews cover only the pages
 * near the reader; a few fast flings in a row outran them. */
const THUMB_W = 200; // px wide: ≈ 5–10 KB each, ~4 MB for a 500-page book
const THUMB_Q = 0.6;
const THUMB_BATCH = 3; // per idle task
const THUMB_SAVE_EVERY = 24; // thumbs per IndexedDB write

/** Fit text: the text column fills the safe area (clear of the Dynamic Island and the rounded
 * corners in landscape), with this much space each side (CSS px). */
const FIT_MARGIN = 14;
const FIT_MAX = 2.5;
const FIT_SAMPLE = 6; // pages read to find the text column
/** Past the zoom limits a pinch keeps moving, ever more slowly, then springs back (like iOS). */
const rubberBand = (s: number, lo: number, hi: number) => (s < lo ? lo * (s / lo) ** 0.35 : s > hi ? hi * (s / hi) ** 0.35 : s);

type TextBox = { x0: number; x1: number };

/** The text column across a few pages, as fractions of page width (2nd–98th percentile of
 * line starts and ends, so a stray page number or marginal note doesn't widen it). */
async function findTextBox(doc: PDFDocumentProxy, from: number): Promise<TextBox | null> {
  const lefts: number[] = [];
  const rights: number[] = [];
  for (let n = from; n < from + FIT_SAMPLE && n <= doc.numPages; n++) {
    const p = await doc.getPage(n);
    const vp = p.getViewport({ scale: 1 });
    const content = await p.getTextContent();
    for (const it of content.items) {
      if (!('str' in it) || !it.str.trim() || !it.width) continue;
      const [a, b, , , e, f] = it.transform as number[];
      if (Math.abs(b) > 0.01 || a <= 0) continue; // rotated text
      const [l] = vp.convertToViewportPoint(e, f);
      const [r] = vp.convertToViewportPoint(e + it.width, f);
      lefts.push(Math.min(l, r) / vp.width);
      rights.push(Math.max(l, r) / vp.width);
    }
  }
  if (lefts.length < 8) return null;
  lefts.sort((x, y) => x - y);
  rights.sort((x, y) => x - y);
  const x0 = Math.max(0, lefts[Math.floor(lefts.length * 0.02)]);
  const x1 = Math.min(1, rights[Math.ceil(rights.length * 0.98) - 1]);
  return x1 - x0 > 0.3 ? { x0, x1 } : null;
}

/** Flattens the PDF outline to the chapters a reader would pick from (two levels deep). */
async function readOutline(doc: PDFDocumentProxy): Promise<OutlineItem[]> {
  const outline = await doc.getOutline().catch(() => null);
  if (!outline?.length) return [];
  const out: OutlineItem[] = [];
  const walk = async (items: typeof outline, depth: number) => {
    for (const it of items) {
      let page = 0;
      try {
        const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest;
        const ref = dest?.[0];
        if (ref && typeof ref === 'object') page = (await doc.getPageIndex(ref)) + 1;
        else if (typeof ref === 'number') page = ref + 1;
      } catch {
        /* unresolvable entry */
      }
      const title = it.title?.trim();
      if (page && title) out.push({ title, page, depth });
      if (depth < 1 && it.items?.length) await walk(it.items, depth + 1);
    }
  };
  await walk(outline, 0);
  return out;
}

/** Part of a page: `x`, `y` in page CSS px, `w`, `h` in canvas pixels. */
type Crop = { x: number; y: number; w: number; h: number };

/** Theme a page thumb is stored under. Dark and Black thumbs from before 2.0.3.2 may show photos
 * as negatives (Learnings R12, R13) or older, dimmer ink, so they're stored under a new name and the old ones go unread. */
const storedTheme = (t: ReaderTheme) => (isInverted(t) ? `${t}|photos6` : t);

/** Renders one page (or the `crop` of it) into a fresh canvas with the theme baked in (see tint.ts). */
async function drawPage(
  doc: PDFDocumentProxy,
  num: number,
  scale: number,
  ratio: number,
  theme: ReaderTheme,
  onTask?: (t: { cancel(): void }) => void,
  isCancelled: () => boolean = () => false,
  crop?: Crop,
): Promise<HTMLCanvasElement | null> {
  const p = await doc.getPage(num);
  if (isCancelled()) return null;
  const viewport = p.getViewport({ scale });
  let canvas = document.createElement('canvas');
  canvas.width = crop ? crop.w : Math.floor(viewport.width * ratio);
  canvas.height = crop ? crop.h : Math.floor(viewport.height * ratio);
  const dx = crop ? -crop.x * ratio : 0;
  const dy = crop ? -crop.y * ratio : 0;
  const task = p.render({
    canvas,
    viewport,
    transform: ratio !== 1 || crop ? [ratio, 0, 0, ratio, dx, dy] : undefined,
    background: '#ffffff',
  });
  onTask?.(task);
  try {
    await task.promise;
  } catch {
    canvas.width = 0;
    return null;
  }
  if (isCancelled()) {
    canvas.width = 0;
    return null;
  }
  // dark/black: find the page's photos so they keep their colours (see tint.ts)
  const imgs = isInverted(theme) ? toCanvasSpace(await pageImageMatrices(p, task), viewport.transform, ratio, dx, dy) : [];
  if (isCancelled()) {
    canvas.width = 0;
    return null;
  }
  canvas = tintCanvas(canvas, theme, imgs);
  canvas.className = 'pdf-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}

/** `drawPage` in a render worker when there's a pool (2.0), else on the main thread. `onTask`
 * gets something to cancel either way. */
async function paint(
  pool: RenderPool | null,
  doc: PDFDocumentProxy,
  num: number,
  scale: number,
  ratio: number,
  theme: ReaderTheme,
  bias: number,
  onTask?: (t: { cancel(): void }) => void,
  isCancelled: () => boolean = () => false,
  crop?: Crop,
): Promise<HTMLCanvasElement | null> {
  if (!pool || pool.broken) return drawPage(doc, num, scale, ratio, theme, onTask, isCancelled, crop);
  const h = pool.render({ page: num, scale, ratio, theme, crop, bias });
  onTask?.(h);
  const bitmap = await h.promise;
  if (!bitmap) return null;
  if (isCancelled()) {
    bitmap.close();
    return null;
  }
  return bitmapCanvas(bitmap);
}

/** First-pass resolution for a page box (capped at 2x DPR / 2.2 MP). */
const firstPassRatio = (baseW: number, baseH: number, scale: number) =>
  Math.min(window.devicePixelRatio || 1, FIRST_PASS_MAX_DPR, Math.sqrt(FIRST_PASS_PIXELS / (baseW * scale * baseH * scale)));
const canvasKey = (scale: number, theme: ReaderTheme) => `${scale.toFixed(4)}|${window.devicePixelRatio || 1}|${theme}`;

/** `real`: measured. Otherwise a guess (page 1's size) that the layout uses until a probe lands. */
type Size = { w: number; h: number; real?: boolean };
type Task = () => Promise<void>;

/** Main-queue bias, added to a task's distance from the current page (lower runs first):
 * text layers go after the canvases of the pages around it, so a landing paints them first. */
const BIAS_CANVAS = 0;
const BIAS_TEXT = 1.5;
/** Real page sizes for the live range: before any canvas, since a page only goes live once its size is known. */
const BIAS_SIZE = -0.5;
/** Work that answers a tap (a lookup's page text, a theme switch, the scrubber's preview): next in line. */
const BIAS_NOW = -1e6;
/** Nice to have when the queue is otherwise empty (the chapter list). */
const BIAS_LATE = 50;
/** Detail tiles for what's on screen: after the page canvases of the current page and the two
 * either side (what the next flick shows), before the pages further ahead. 1.8.9 ran tiles before
 * every canvas: a reader who scrolled again within a few hundred ms cancelled the tile and the
 * next settle started with a tile again, so the pages ahead never got a canvas and every scroll
 * showed the low-res previews (1.9.0). */
const BIAS_DETAIL = 2.4;
/** 2.0.3.7: right after a zoom the screen shows the old tile stretched; its redraw goes first. */
const BIAS_DETAIL_ZOOM = -0.25;

/**
 * The one gate to pdf.js: every call the reader makes goes through here (Learnings rule 1). One
 * job at a time, and never while the user is scrolling, pinching or zooming: pdf.js draws on the
 * main thread, so work mid-gesture is what makes native scrolling stutter on iPhone.
 * - `request`: first-pass canvases and text layers, nearest-to-current page first.
 * - `requestIdle`: detail tiles, previews and page-size probes. They run only when nothing else is queued
 *   and the reader has been still for QUIET_MS, lowest `prio` first.
 */
class RenderScheduler {
  private queue = new Map<string, { page: number; bias: number; task: Task; keep: boolean }>();
  private idle = new Map<string, { prio: number; task: Task }>();
  private running = false;
  private timer: number | undefined;
  private quietSince = performance.now();
  private _scrolling = false;
  /** A pinch or zoom animation is running: nothing renders until it ends (see pump). */
  private _held = false;
  /** Cancels the render in flight that a gesture should cut short (a detail tile). */
  interrupt: (() => void) | null = null;
  current = 1;
  /** Way the reader is moving: of two pages equally near, the one ahead goes first. */
  dir = 1;
  private soon = false;
  get scrolling() {
    return this._scrolling;
  }
  set scrolling(v: boolean) {
    if (v && !this._scrolling) this.interrupt?.();
    this._scrolling = v;
    if (!v) this.quietSince = performance.now();
  }
  get held() {
    return this._held;
  }
  set held(v: boolean) {
    this._held = v;
    if (v) {
      this.interrupt?.();
      return;
    }
    this.quietSince = performance.now();
    this.schedulePlace();
    this.pump();
  }
  /** `keep`: survives `dropOutside` (work someone is waiting on, not tied to a page). */
  request(key: string, page: number, bias: number, task: Task, keep = false) {
    this.queue.set(key, { page, bias, task, keep });
    // pump once the whole commit has queued its work, not on the first page's effect
    if (this.soon) return;
    this.soon = true;
    queueMicrotask(() => {
      this.soon = false;
      this.pump();
    });
  }
  cancel(key: string) {
    this.queue.delete(key);
  }
  /** Drops queued work for pages outside [lo, hi] (the reader moved on). Their components
   * cancel it too, but only after React commits, and settle pumps before that. */
  dropOutside(lo: number, hi: number) {
    for (const [k, v] of this.queue) if (!v.keep && (v.page < lo || v.page > hi)) this.queue.delete(k);
  }
  /** 2.0: finished bitmaps from the render pool go on screen one per frame, never mid-pinch. */
  private placing: Array<() => void> = [];
  private placeFrame = 0;
  place(fn: () => void) {
    this.placing.push(fn);
    this.schedulePlace();
  }
  private schedulePlace() {
    if (this.placeFrame || this._held || !this.placing.length) return;
    this.placeFrame = requestAnimationFrame(() => {
      this.placeFrame = 0;
      if (this._held) return;
      this.placing.shift()?.();
      this.schedulePlace();
    });
  }
  requestIdle(key: string, prio: number, task: Task) {
    this.idle.set(key, { prio, task });
    this.pump();
  }
  cancelIdle(key: string) {
    this.idle.delete(key);
  }
  pump = () => {
    window.clearTimeout(this.timer);
    if (this.running || this._scrolling || this._held) return;
    let task: Task | undefined;
    if (this.queue.size) {
      let bestKey = '';
      let best = Infinity;
      for (const [k, v] of this.queue) {
        const d = v.page - this.current;
        const cost = Math.abs(d) + v.bias + (d * this.dir < 0 ? 0.25 : 0);
        if (cost < best) [bestKey, best] = [k, cost];
      }
      task = this.queue.get(bestKey)!.task;
      this.queue.delete(bestKey);
    } else if (this.idle.size) {
      const wait = QUIET_MS - (performance.now() - this.quietSince);
      if (wait > 0) {
        this.timer = window.setTimeout(this.pump, wait + 5);
        return;
      }
      let bestKey = '';
      let bestPrio = Infinity;
      for (const [k, v] of this.idle) if (v.prio < bestPrio) [bestKey, bestPrio] = [k, v.prio];
      task = this.idle.get(bestKey)!.task;
      this.idle.delete(bestKey);
    }
    if (!task) return;
    this.running = true;
    task()
      .catch(() => {})
      .finally(() => {
        this.running = false;
        // yield a frame so input/scroll handling gets in between renders
        requestAnimationFrame(this.pump);
      });
  };
}

/**
 * PDF reader built on the browser's own scrolling so iOS does the work on the compositor: one
 * vertical column of pages with native momentum scrolling (1.8.5: the only layout).
 * Only nearby pages hold a canvas, and only ~17 page boxes exist at all (spacers stand in for the
 * rest). A page goes live only once its real size is known, so a size correction never moves the
 * text you're reading. Each live page has a canvas (capped so scrolling stays cheap; once the reader
 * settles, detail tiles redraw what's on screen at full resolution) and PDF.js's TextLayer on top for native selection.
 * Zoom is a multiplier of fit-to-width, so rotating keeps the same page and relative zoom. Every
 * book opens at the default zoom (fit text, inside the safe area), and that's also the furthest out.
 */
// memo: the shell re-renders on every reader-bars toggle and selection change; the reader needn't.
const PdfReader = memo(
  forwardRef<ReaderHandle, ReaderProps>(function PdfReader(props, ref) {
    const { book, data, theme } = props;
    const propsRef = useRef(props);
    propsRef.current = props;

    const scrollerRef = useRef<HTMLDivElement>(null);
    const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
    const trackRef = useRef<HTMLDivElement>(null);
    /** Holds the scroll range while a live zoom shrinks the track (see beginLiveZoom). */
    const extentRef = useRef<HTMLDivElement>(null);
    const scheduler = useMemo(() => new RenderScheduler(), []);
    const pageRef = useRef(0);
    /** Runs `task` through the gate, next in line, and hands back its result. */
    const gateSeq = useRef(0);
    const viaGate = useCallback(
      <T,>(task: () => Promise<T>, bias = BIAS_NOW) =>
        new Promise<T>((resolve, reject) =>
          scheduler.request(`g${++gateSeq.current}`, pageRef.current, bias, () => task().then(resolve, reject), true),
        ),
      [scheduler],
    );

    const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
    const [sizes, setSizes] = useState<Size[]>([]);
    const [page, setPage] = useState(() => Math.max(1, book.progress.pdfPage ?? 1));
    const [manualZoom, setManualZoom] = useState(1);
    /** At the default zoom (fit text): zoom follows the text column, in either orientation. A
     * saved zoom is never restored: every open starts here. */
    const [autoFit, setAutoFit] = useState(true);
    /** undefined while it's being read: pages wait for it, so nothing renders at the wrong zoom first. */
    const [textBox, setTextBox] = useState<TextBox | null | undefined>(undefined);
    const [outline, setOutline] = useState<OutlineItem[] | null>(null);
    const [viewport, setViewport] = useState<Size>({ w: 0, h: 0 });
    const viewportRef = useRef<Size>({ w: 0, h: 0 });
    /** Safe-area insets left and right (the Dynamic Island side in landscape), from CSS env(). */
    const [insets, setInsets] = useState({ l: 0, r: 0 });
    const insetProbe = useRef<HTMLDivElement>(null);
    const [range, setRange] = useState<[number, number]>([page - 1, page + 1]);

    const numPages = sizes.length;
    pageRef.current = page;
    scheduler.current = page;
    /** The page the mounted window is centred on. Follows the scroll position while
     * scrolling (cheap, no pdf.js work) so a fling never runs past the mounted boxes. */
    const [mountAt, setMountAt] = useState(page);
    const mountAtRef = useRef(mountAt);
    mountAtRef.current = mountAt;
    /** Direction of the last scroll (+1 forward, -1 back): lookahead and prefetch lean that way. */
    const dirRef = useRef(1);
    const lastPosRef = useRef(0);

    /** Where to put the reader back after a layout change: page + fraction scrolled into it. */
    const anchor = useRef({ page, frac: 0 });
    const needsRestore = useRef(true);
    /** Redraws the on-screen detail tiles once the reader is idle (set below, called on settle). */
    const refreshDetailRef = useRef<() => void>(() => {});
    /** Tells the fling cap that the next scroll is Owl's own (a page jump, the arrow keys). */
    const flingDisarm = useRef<() => void>(() => {});
    /** Owl's own glide is moving the track (2.0.6.2): the scroll box hasn't moved yet. */
    const gliding = useRef(false);
    /** 2.0.3.7: where a zoom's own restore put the scroll box. Its scroll event isn't the reader
     * scrolling, so it mustn't hold the queue (and the screen's sharp redraw) for SCROLL_IDLE_MS. */
    const ownScroll = useRef<{ l: number; t: number } | null>(null);
    /** Fingers on the scroll box right now (2.0.6.1). */
    const fingersDown = useRef(0);
    const zoomFocal = useRef<{ fx: number; fy: number; mx: number; my: number; page: number } | null>(null);

    // ---- lazy page sizes. The size table is the only thing that knows a page's size (audit M2): real
    // sizes come from probes (the live range first, then current ± PROBE_WINDOW while idle), never
    // from renders. They're applied in one batch while the reader is still, and the restore effect
    // then puts the anchor page back exactly where it was, so a page above changing height never
    // moves the text you read. A page goes live (canvas, text layer) only once its size is real.
    const sizesRef = useRef(sizes);
    sizesRef.current = sizes;
    const probed = useRef(new Set<number>());
    const pendingSizes = useRef(new Map<number, Size>());
    const flushSizes = useCallback(() => {
      if (scheduler.scrolling || pendingSizes.current.size === 0) return;
      const updates = [...pendingSizes.current];
      pendingSizes.current.clear();
      // a guess that was right only flips `real`: the geometry is the same, so the scroll position
      // (and any smooth scroll in flight, e.g. a page turn) is left alone
      const cur = sizesRef.current;
      if (updates.some(([num, sz]) => cur[num - 1] && (cur[num - 1].w !== sz.w || cur[num - 1].h !== sz.h)))
        needsRestore.current = true;
      setSizes((prev) => {
        const next = prev.slice();
        for (const [num, sz] of updates) if (next[num - 1]) next[num - 1] = sz;
        return next;
      });
    }, [scheduler]);
    const reportSize = useCallback(
      (num: number, w: number, h: number) => {
        probed.current.add(num);
        const cur = sizesRef.current[num - 1];
        if (!cur || cur.real) return;
        pendingSizes.current.set(num, { w, h, real: true });
        flushSizes();
      },
      [flushSizes],
    );

    // ---- load document + page sizes
    useEffect(() => {
      let cancelled = false;
      let loaded: PDFDocumentProxy | null = null;
      const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) });
      task.promise.then(
        async (d) => {
          if (cancelled) return void d.destroy();
          loaded = d;
          const start = Math.min(Math.max(1, pageRef.current), d.numPages);
          // Only page 1 and the start page are measured up front. Every other page assumes page 1's
          // size until the lazy probe (or its own render) reports the real one.
          const first = (await d.getPage(1)).getViewport({ scale: 1 });
          const startVp = start === 1 ? first : (await d.getPage(start)).getViewport({ scale: 1 });
          if (cancelled) return;
          const initial: Size[] = Array.from({ length: d.numPages }, () => ({ w: first.width, h: first.height }));
          initial[0] = { w: first.width, h: first.height, real: true };
          initial[start - 1] = { w: startVp.width, h: startVp.height, real: true };
          probed.current = new Set([1, start]);
          pendingSizes.current.clear();
          anchor.current = { page: start, frac: 0 };
          needsRestore.current = true;
          setPage(start);
          setRange([start - 1, start + 1]);
          setSizes(initial);
          setDoc(d);
          viaGate(() => findTextBox(d, Math.max(1, Math.min(start, d.numPages - FIT_SAMPLE + 1))))
            .catch(() => null)
            .then((tb) => !cancelled && setTextBox(tb));
        },
        (err) => {
          console.error(err);
          if (!cancelled) propsRef.current.onError("This PDF couldn't be opened. It may be damaged or password-protected.");
        },
      );
      return () => {
        cancelled = true;
        task.destroy();
        loaded?.destroy();
      };
    }, [data, viaGate]);

    // ---- 2.0: draw pages in workers once the book is open (the first screen draws on the main
    // thread meanwhile). The first worker also measures every page, so pages go live while scrolling.
    const [pool, setPool] = useState<RenderPool | null>(null);
    const poolRef = useRef(pool);
    poolRef.current = pool;
    useEffect(() => {
      if (!doc) return;
      let cancelled = false;
      let opened: RenderPool | null = null;
      // each worker holds its own parsed copy of the book: one for a big book, two otherwise
      const count = (navigator.hardwareConcurrency || 2) >= 4 && data.byteLength < POOL_SPLIT_BYTES ? 2 : 1;
      void RenderPool.open(data, count, pageRef.current, (list) => {
        for (let i = 0; i < list.length; i += 3) reportSize(list[i], list[i + 1], list[i + 2]);
      }).then((p) => {
        if (!p) return;
        if (cancelled) return p.destroy();
        opened = p;
        p.ranker = scheduler;
        p.onBroken = () => !cancelled && setPool(null);
        setPool(p);
      });
      return () => {
        cancelled = true;
        opened?.destroy();
        setPool(null);
      };
    }, [doc, data, reportSize, scheduler]);

    // ---- viewport size (rotation / resize)
    useEffect(() => {
      const el = scrollerRef.current!;
      const measure = () => {
        const cs = insetProbe.current && getComputedStyle(insetProbe.current);
        const l = cs ? parseFloat(cs.paddingLeft) || 0 : 0;
        const r = cs ? parseFloat(cs.paddingRight) || 0 : 0;
        setInsets((v) => (v.l === l && v.r === r ? v : { l, r }));
        const next = { w: el.clientWidth, h: el.clientHeight };
        const v = viewportRef.current;
        if (v.w === next.w && v.h === next.h) return;
        // set now, not in the state updater (which runs later, in render): any scroll the browser
        // fires before the restore must not move the anchor
        needsRestore.current = true;
        flingDisarm.current();
        viewportRef.current = next;
        setViewport(next);
      };
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      measure();
      // the insets change with rotation, sometimes a beat after the resize
      const mq = matchMedia('(orientation: landscape)');
      mq.addEventListener('change', measure);
      return () => {
        ro.disconnect();
        mq.removeEventListener('change', measure);
      };
    }, []);

    // ---- per-page CSS size
    const safeW = Math.max(100, viewport.w - insets.l - insets.r);
    /** Horizontal centre of the safe area: where the text column sits at the default zoom. */
    const safeMid = insets.l + safeW / 2;
    const availW = Math.max(100, safeW - PAD * 2);
    const fitZoom = useMemo(() => {
      if (!textBox || !viewport.w) return 1;
      const z = (safeW - FIT_MARGIN * 2) / ((textBox.x1 - textBox.x0) * availW);
      return z < 1.02 ? 1 : Math.min(FIT_MAX, z);
    }, [textBox, viewport.w, safeW, availW]);
    const maxZoom = Math.max(MAX_ZOOM, fitZoom * MAX_OVER_DEFAULT);
    const zoom = autoFit ? fitZoom : Math.min(maxZoom, Math.max(fitZoom, manualZoom));
    const atDefault = autoFit || zoom <= fitZoom * 1.001;
    const atDefaultRef = useRef(atDefault);
    atDefaultRef.current = atDefault;
    const fitting = atDefault && fitZoom > 1;
    const limitsRef = useRef({ min: fitZoom, max: maxZoom });
    limitsRef.current = { min: fitZoom, max: maxZoom };
    // a zoom that isn't a pinch (fit text arriving, rotating, the Fit button) keeps the reading spot
    const lastZoom = useRef(zoom);
    if (lastZoom.current !== zoom) {
      lastZoom.current = zoom;
      if (!zoomFocal.current) needsRestore.current = true;
    }
    const scaleOf = useCallback((i: number) => (availW / sizes[i].w) * zoom, [availW, sizes, zoom]);
    const cssSize = (i: number) => {
      const s = scaleOf(i);
      return { w: Math.floor(sizes[i].w * s), h: Math.floor(sizes[i].h * s) };
    };
    /** Scroll-mode geometry from sizes alone (no DOM): box heights and each page's top inside the
     * track, not counting the track's top padding. Spacers make the DOM match these exactly. */
    const geo = useMemo(() => {
      const n = sizes.length;
      const heights = new Array<number>(n);
      const widths = new Array<number>(n);
      const tops = new Array<number>(n + 1);
      let maxW = 0;
      tops[0] = 0;
      for (let i = 0; i < n; i++) {
        const s = scaleOf(i);
        heights[i] = Math.floor(sizes[i].h * s);
        widths[i] = Math.floor(sizes[i].w * s);
        maxW = Math.max(maxW, widths[i]);
        tops[i + 1] = tops[i] + heights[i] + GAP;
      }
      return { heights, widths, tops, maxW };
    }, [sizes, scaleOf]);
    const geoRef = useRef(geo);
    geoRef.current = geo;
    /** The track's top padding (8px + the safe-area inset), read from CSS. */
    const padTop = () => (trackRef.current ? parseFloat(getComputedStyle(trackRef.current).paddingTop) || 0 : 0);

    // ---- which page is current / which pages are near (from scroll position)
    /** `midScroll` (2.0, with a render pool): only the live range and the pool's ranking move, so
     * pages get drawn during a fling; the page label and the mounted window wait for the settle. */
    const locate = useCallback(
      (midScroll = false) => {
        const el = scrollerRef.current;
        if (!el || !numPages) return;
        const { tops, heights } = geoRef.current;
        const top = el.scrollTop - padTop();
        const probe = top + el.clientHeight * 0.3;
        // binary search the last page whose top is above the probe line
        let a = 0;
        let b = numPages - 1;
        while (a < b) {
          const m = (a + b + 1) >> 1;
          if (tops[m] <= probe) a = m;
          else b = m - 1;
        }
        const current = a + 1;
        const frac = (top - tops[a]) / Math.max(1, heights[a]);
        if (Math.abs(el.scrollTop - lastPosRef.current) > 4) dirRef.current = el.scrollTop > lastPosRef.current ? 1 : -1;
        lastPosRef.current = el.scrollTop;
        // visible range plus lookahead, leaning the way the reader last moved (1.9.3: 6 screens ahead,
        // 2 behind, was 3 and 1, so a quick flick lands on drawn pages instead of stand-ins)
        const above = dirRef.current > 0 ? LIVE_BEHIND : LIVE_AHEAD;
        const below = dirRef.current > 0 ? LIVE_AHEAD : LIVE_BEHIND;
        let first = a;
        while (first > 0 && tops[first] > top - el.clientHeight * above) first--;
        let last = a;
        while (last < numPages - 1 && tops[last + 1] < top + el.clientHeight * below) last++;
        const lo = first + 1;
        const hi = last + 1;
        // while a rotation or zoom waits for its restore, scroll positions belong to the old layout
        // (or a clamp mid-rotation): keep the reading spot from before it (2.0.3.3)
        if (!needsRestore.current) anchor.current = { page: current, frac };
        // the scheduler must rank by the new page now: settle pumps before React re-renders
        scheduler.current = current;
        scheduler.dir = dirRef.current;
        scheduler.dropOutside(lo, hi);
        if (!midScroll) {
          if (current !== pageRef.current) setPage(current);
          setMountAt(current);
        }
        setRange((r) => (r[0] === lo && r[1] === hi ? r : [lo, hi]));
      },
      [numPages, scheduler],
    );

    // the pages render only once the fit zoom is known, so a book never opens at the wrong zoom
    const ready = !!doc && numPages > 0 && viewport.w > 0 && textBox !== undefined;

    /** A live zoom scales the track, the column of pages *inside* the scroll box, around a
     * point fixed in the content. The scroll box keeps its full-screen clip, so pinching out
     * shows the pages around the old screen. (1.8.4–1.8.5 scaled the scroll box itself: its clip
     * shrank with it, so zooming out showed the old screen in a small box with nothing around it.)
     * `ox`, `oy`: the focal point relative to the scroll box. */
    const beginLiveZoom = useCallback((ox: number, oy: number) => {
      const el = scrollerRef.current;
      const track = trackRef.current;
      const extent = extentRef.current;
      if (!el || !track || !extent) return;
      flingDisarm.current(); // a glide moving the track lands first (2.0.6.2)
      // A shrinking track would shrink the scroll range and the browser would clamp scrollTop
      // (a jump mid-pinch near the end of the book or the right edge): pin the range as it is.
      extent.style.width = `${el.scrollWidth}px`;
      extent.style.height = `${el.scrollHeight}px`;
      track.style.transformOrigin = `${el.scrollLeft + ox}px ${el.scrollTop + oy}px`;
      // 2.0.3.8: only the bitmaps show while it scales, so no step re-paints the column (see CSS)
      el.classList.add('pdf-pinching');
    }, []);
    /** Sets the preview's scale (animated on the compositor when `ms`; `linear` for a pinch's
     * frame-to-frame steps), plus a shift on screen (`dx`, `dy`: where the layout will put it).
     * One style write. */
    const setLiveZoom = useCallback((scale: number, ms = 0, linear = false, dx = 0, dy = 0) => {
      const track = trackRef.current;
      if (!track) return;
      track.style.transition = ms ? `transform ${ms}ms ${linear ? 'linear' : 'var(--ease-ios)'}` : 'none';
      track.style.transform = dx || dy ? `translate(${dx}px, ${dy}px) scale(${scale})` : `scale(${scale})`;
    }, []);
    const endLiveZoom = useCallback(() => {
      const track = trackRef.current;
      const extent = extentRef.current;
      if (track && track.style.transform) {
        track.style.transition = 'none';
        track.style.transform = '';
      }
      if (extent && extent.style.height) {
        extent.style.width = '';
        extent.style.height = '';
      }
      scrollerRef.current?.classList.remove('pdf-pinching');
    }, []);

    // ---- restore position after anything that changes layout (open, rotate, zoom)
    useLayoutEffect(() => {
      const el = scrollerRef.current;
      if (!el || !ready) return; // keep needsRestore until there are pages to scroll to
      const focal = zoomFocal.current;
      zoomFocal.current = null;
      // clear the live zoom in the same frame the real sizes land
      endLiveZoom();

      if (focal) {
        const pageEl = pageRefs.current[focal.page - 1];
        if (pageEl) {
          flingDisarm.current();
          // 2.0.6: end the momentum of a two-finger pan first, or iOS keeps the old scroll offset
          // in the new layout and lands pages away. Overflow hidden for one layout ends it, as in
          // the fling cap. 2.0.6.1: only with no finger down: on a finger that's still panning,
          // iOS cancels its touch, so a second finger then can't start a pinch.
          const stop = fingersDown.current === 0;
          if (stop) el.style.overflow = 'hidden';
          el.scrollLeft = pageEl.offsetLeft + focal.fx * pageEl.offsetWidth - focal.mx;
          el.scrollTop = pageEl.offsetTop + focal.fy * pageEl.offsetHeight - focal.my;
          if (stop) {
            void el.offsetHeight;
            el.style.overflow = '';
          }
          ownScroll.current = { l: el.scrollLeft, t: el.scrollTop };
          needsRestore.current = false;
          locate();
          return;
        }
      }
      if (!needsRestore.current) return;
      needsRestore.current = false;
      const { page: p, frac } = anchor.current;
      const { tops, heights } = geoRef.current;
      // Owl's own jump, not a fling: the fling cap must not glide on from it (2.0.3.3)
      flingDisarm.current();
      el.scrollTop = padTop() + tops[p - 1] + frac * heights[p - 1];
      locate();
    }, [viewport, zoom, sizes, ready, locate, endLiveZoom]);

    // ---- scroll handling. While the finger or momentum is moving we do *nothing* but note
    // that we're scrolling: no React state, no DOM changes, no pdf.js work. iOS scrolls on its
    // own thread, but it still needs the main thread free to paint newly exposed content.
    // Position, page label and which pages are live all update once scrolling settles.
    useEffect(() => {
      const el = scrollerRef.current!;
      let idle: number | undefined;
      let frame = 0;
      const settle = () => {
        if (gliding.current) {
          idle = window.setTimeout(settle, SCROLL_IDLE_MS); // it settles when the glide lands
          return;
        }
        scheduler.scrolling = false;
        locate();
        flushSizes();
        refreshDetailRef.current();
        scheduler.pump();
      };
      // Once a frame at most: keep page boxes mounted under (and ahead of) the viewport. Reads scrollTop and the size table only; boxes show their cached preview.
      let lastTop = el.scrollTop;
      let lastLive = 0;
      const track = () => {
        frame = 0;
        const now = performance.now();
        if (poolRef.current && now - lastLive > LIVE_EVERY_MS) {
          lastLive = now;
          locate(true);
        }
        const n = geoRef.current.tops.length - 1;
        if (!n) return;
        const top = el.scrollTop;
        const dir = top >= lastTop ? 1 : -1;
        lastTop = top;
        const { tops } = geoRef.current;
        const probe = top - padTop() + el.clientHeight * 0.5;
        let a = 0;
        let b = n - 1;
        while (a < b) {
          const m = (a + b + 1) >> 1;
          if (tops[m] <= probe) a = m;
          else b = m - 1;
        }
        const centre = Math.min(n, Math.max(1, a + 1 + dir * MOUNT_LEAD));
        if (Math.abs(centre - mountAtRef.current) >= MOUNT_LEAD) {
          mountAtRef.current = centre;
          setMountAt(centre);
        }
      };
      const onScroll = () => {
        const own = ownScroll.current;
        ownScroll.current = null;
        if (own && own.l === el.scrollLeft && own.t === el.scrollTop) return;
        scheduler.scrolling = true;
        window.clearTimeout(idle);
        idle = window.setTimeout(settle, SCROLL_IDLE_MS);
        if (!frame) frame = requestAnimationFrame(track);
      };
      el.addEventListener('scroll', onScroll, { passive: true });
      return () => {
        el.removeEventListener('scroll', onScroll);
        window.clearTimeout(idle);
        cancelAnimationFrame(frame);
      };
    }, [locate, scheduler, flushSizes]);

    // ---- glide (2.0.6.2; was the 1.9.2 fling cap). WebKit drops every touch event of a touch
    // that stops a native momentum scroll (its layout test
    // no-touch-events-when-stopping-momentum-scroll-in-overflow), so a pinch on a page that was
    // still gliding never reached Owl. So Owl stops iOS's momentum as soon as it's seen (overflow
    // hidden for one layout, with no finger down) and glides on itself: the track slides on the
    // compositor (one CSS transition, iOS's deceleration as a linear() curve, capped at
    // FLING_CAP), and the scroll offset takes the distance when it ends. A touch freezes the
    // glide where it is and hands the offset to the scroll box in the same task, so the touch
    // (and a pinch) is Owl's from its first event. Programmatic scrolls are never touched.
    useEffect(() => {
      const el = scrollerRef.current!;
      const trackEl = trackRef.current!;
      let touching = false;
      let releasedAt = -1e9;
      let prev: { t: number; top: number; left: number } | null = null;
      let speed = { x: 0, y: 0 };
      let glide: { dx: number; dy: number; timer: number } | null = null;
      const K = -Math.log(FLING_DECAY); // per second
      /** Puts what the glide has moved so far into the scroll offset and clears the slide. */
      const land = () => {
        if (!glide) return;
        const m = new DOMMatrixReadOnly(getComputedStyle(trackEl).transform);
        window.clearTimeout(glide.timer);
        glide = null;
        gliding.current = false;
        trackEl.style.transition = 'none';
        trackEl.style.transform = '';
        el.scrollLeft -= m.m41;
        el.scrollTop -= m.m42;
      };
      const startGlide = (vx: number, vy: number) => {
        // end the native momentum (no finger is down: see onTouchEnd)
        el.style.overflow = 'hidden';
        void el.offsetHeight;
        el.style.overflow = '';
        const cap = Math.min(1, FLING_CAP / Math.max(1, Math.hypot(vx, vy)));
        vx *= cap;
        vy *= cap;
        // distance for ever is v / K; stop where the speed falls to 20 px/s, or at an edge
        const v = Math.hypot(vx, vy);
        let T = Math.log(Math.max(1, v / 20)) / K;
        const reach = (1 - Math.exp(-K * T)) / K; // distance per unit of speed by T
        let dx = vx * reach;
        let dy = vy * reach;
        const maxTop = el.scrollHeight - el.clientHeight;
        const maxLeft = el.scrollWidth - el.clientWidth;
        const fy = dy ? Math.min(1, Math.max(0, (dy > 0 ? maxTop - el.scrollTop : el.scrollTop) / Math.abs(dy))) : 1;
        const fx = dx ? Math.min(1, Math.max(0, (dx > 0 ? maxLeft - el.scrollLeft : el.scrollLeft) / Math.abs(dx))) : 1;
        const f = Math.min(fx, fy); // the first edge it reaches ends it, at speed
        if (f < 1) {
          T = -Math.log(1 - f * (1 - Math.exp(-K * T))) / K;
          dx *= f;
          dy *= f;
        }
        if (T < 0.05 || Math.hypot(dx, dy) < 2) return;
        const end = 1 - Math.exp(-K * T);
        const pts = Array.from({ length: 21 }, (_, i) => ((1 - Math.exp(-K * T * (i / 20))) / end).toFixed(4));
        const ms = Math.round(T * 1000);
        gliding.current = true;
        scheduler.scrolling = true; // no pdf.js work while it moves (rule 1)
        trackEl.style.transition = 'none';
        trackEl.style.transform = 'translate(0px, 0px)';
        void trackEl.offsetHeight;
        trackEl.style.transition = `transform ${ms}ms linear(${pts.join(', ')})`;
        trackEl.style.transform = `translate(${-dx}px, ${-dy}px)`;
        glide = { dx, dy, timer: window.setTimeout(land, ms + 30) };
      };
      const onTouchStart = () => {
        touching = true;
        land(); // before the pinch handler measures anything
        prev = null;
      };
      const onTouchEnd = (e: TouchEvent) => {
        if (e.touches.length) return;
        touching = false;
        releasedAt = performance.now();
        prev = null;
        speed = { x: 0, y: 0 };
      };
      const onScroll = () => {
        if (touching || glide) return;
        const t = performance.now();
        if (t - releasedAt > 3000) return; // not a fling (a jump, the arrow keys, a restore)
        const top = el.scrollTop;
        const left = el.scrollLeft;
        if (prev && t - prev.t > 4) {
          const vy = ((top - prev.top) / (t - prev.t)) * 1000;
          const vx = ((left - prev.left) / (t - prev.t)) * 1000;
          speed = speed.x || speed.y ? { x: speed.x * 0.5 + vx * 0.5, y: speed.y * 0.5 + vy * 0.5 } : { x: vx, y: vy };
          // two samples are enough: the sooner iOS lets go, the sooner a touch is Owl's again
          if (Math.hypot(speed.x, speed.y) > GLIDE_MIN) {
            const { x, y } = speed;
            speed = { x: 0, y: 0 };
            prev = null;
            releasedAt = -1e9;
            startGlide(x, y);
            return;
          }
        }
        prev = { t, top, left };
      };
      flingDisarm.current = () => {
        releasedAt = -1e9;
        land();
      };
      el.addEventListener('touchstart', onTouchStart, { passive: true });
      el.addEventListener('touchend', onTouchEnd, { passive: true });
      el.addEventListener('touchcancel', onTouchEnd, { passive: true });
      el.addEventListener('scroll', onScroll, { passive: true });
      return () => {
        land();
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchend', onTouchEnd);
        el.removeEventListener('touchcancel', onTouchEnd);
        el.removeEventListener('scroll', onScroll);
      };
    }, [scheduler]);

    // ---- probe real page sizes for current ± PROBE_WINDOW, nearest first, after the current
    // page's canvas and text layer (it's an idle task). Replaces 1.1's loop over every page.
    useEffect(() => {
      if (!doc || !numPages) return;
      let cancelled = false;
      const pending = () => {
        const out: number[] = [];
        for (let d = 0; d <= PROBE_WINDOW; d++) {
          for (const n of d ? [page + d, page - d] : [page]) {
            if (n >= 1 && n <= numPages && !probed.current.has(n)) out.push(n);
          }
        }
        return out;
      };
      const step = async () => {
        for (const n of pending().slice(0, PROBE_BATCH)) {
          if (cancelled) return;
          const v = (await doc.getPage(n)).getViewport({ scale: 1 });
          if (cancelled) return;
          reportSize(n, v.width, v.height);
        }
        if (!cancelled && pending().length) scheduler.requestIdle('probe', 10, step);
      };
      if (pending().length) scheduler.requestIdle('probe', 10, step);
      return () => {
        cancelled = true;
        scheduler.cancelIdle('probe');
      };
    }, [doc, numPages, page, reportSize, scheduler]);

    // ---- report progress through the shell's single funnel
    useEffect(() => {
      if (!numPages) return;
      const fraction = numPages > 1 ? (page - 1) / (numPages - 1) : 1;
      // zoom is shown relative to the default: 100% = fit text
      propsRef.current.onLocation({
        fraction,
        page,
        pageCount: numPages,
        label: `Page ${page} of ${numPages}`,
        zoom: zoom / fitZoom,
      });
      propsRef.current.onProgressChange({ pdfPage: page, percentage: Math.round((page / numPages) * 1000) / 10 });
    }, [page, zoom, fitZoom, numPages]);
    // a page turn hides the reader bars (not the first report, and not a zoom)
    const reportedPage = useRef(0);
    useEffect(() => {
      if (!numPages) return;
      if (reportedPage.current && reportedPage.current !== page) propsRef.current.onPageTurn();
      reportedPage.current = page;
    }, [page, numPages]);

    const goToPage = useCallback(
      (n: number, smooth = false, frac = 0) => {
        const el = scrollerRef.current;
        if (!el || !numPages) return;
        const target = Math.min(numPages, Math.max(1, Math.round(n)));
        const behavior: ScrollBehavior =
          smooth && !prefersReducedMotion() && Math.abs(target - pageRef.current) <= 2 ? 'smooth' : 'instant';
        const { tops, heights } = geoRef.current;
        flingDisarm.current();
        el.scrollTo({ top: padTop() + tops[target - 1] + frac * heights[target - 1] - PAD, behavior });
        if (behavior === 'instant') requestAnimationFrame(() => locate());
      },
      [numPages, locate],
    );

    /** The arrow keys: one page on, or (zoomed in past the
     * default) 85% of a screen, so no line is skipped. */
    const step = useCallback(
      (dir: 1 | -1) => {
        const el = scrollerRef.current;
        if (!el || !numPages) return;
        const behavior: ScrollBehavior = prefersReducedMotion() ? 'instant' : 'smooth';
        flingDisarm.current();
        if (!atDefaultRef.current) {
          el.scrollBy({ top: dir * el.clientHeight * 0.85, behavior });
          return;
        }
        // back from part-way down a page goes to that page's own top first
        const p = pageRef.current;
        const pageTop = padTop() + geoRef.current.tops[p - 1] - PAD;
        if (dir < 0 && el.scrollTop > pageTop + 4) el.scrollTo({ top: pageTop, behavior });
        else goToPage(p + dir, true);
      },
      [numPages, goToPage],
    );
    const next = useCallback(() => step(1), [step]);
    const prev = useCallback(() => step(-1), [step]);

    /** Change zoom keeping the point under (mx, my) — viewport coords — fixed on screen. At or
     * below the default zoom it snaps back to the default. `at`: that point in the scroll box's
     * content when a live zoom is on screen (the transform moved it; see the pinch's commit). */
    const zoomAt = useCallback(
      (nextZoom: number, mx?: number, my?: number, at?: { x: number; y: number }) => {
        const el = scrollerRef.current;
        const z = Math.min(maxZoom, nextZoom);
        const toDefault = z <= fitZoom * 1.001;
        if (!el || (toDefault ? autoFit : z === zoom && !autoFit)) return;
        const p = pageRef.current;
        const pageEl = pageRefs.current[p - 1];
        if (pageEl) {
          const rect = el.getBoundingClientRect();
          const cx = (mx ?? rect.left + rect.width / 2) - rect.left;
          const cy = (my ?? rect.top + rect.height / 2) - rect.top;
          zoomFocal.current = {
            page: p,
            mx: cx,
            my: cy,
            fx: ((at ? at.x : el.scrollLeft + cx) - pageEl.offsetLeft) / pageEl.offsetWidth,
            fy: ((at ? at.y : el.scrollTop + cy) - pageEl.offsetTop) / pageEl.offsetHeight,
          };
        }
        setManualZoom(toDefault ? fitZoom : z);
        setAutoFit(toDefault);
      },
      [zoom, autoFit, fitZoom, maxZoom],
    );

    const zoomAnim = useRef<{ timer: number; done: () => void } | null>(null);
    /** Animates the preview to `scale` on the compositor, then calls `done` (once). */
    const animateLiveZoom = useCallback(
      (scale: number, done: () => void, dx = 0, dy = 0) => {
        zoomAnim.current?.done();
        if (prefersReducedMotion()) return done();
        setLiveZoom(scale, ZOOM_ANIM_MS, false, dx, dy);
        let fired = false;
        const finish = () => {
          if (fired) return;
          fired = true;
          window.clearTimeout(zoomAnim.current?.timer);
          zoomAnim.current = null;
          done();
        };
        zoomAnim.current = { timer: window.setTimeout(finish, ZOOM_ANIM_MS + 40), done: finish };
      },
      [setLiveZoom],
    );
    /** Zoom buttons: scale the screen to the new zoom around its centre, then lay it out for real.
     * A tap during the animation retargets it, so quick taps add up in one smooth motion. */
    const zoomRef = useRef(zoom);
    zoomRef.current = zoom;
    const stepTarget = useRef<number | null>(null);
    const stepZoom = useCallback(
      (dir: 1 | -1 | 0) => {
        const el = scrollerRef.current;
        if (!el) return;
        const from = stepTarget.current ?? zoom;
        const want = dir === 0 ? fitZoom : dir > 0 ? from * ZOOM_STEP : from / ZOOM_STEP;
        const t = Math.min(maxZoom, Math.max(fitZoom, want));
        if (Math.abs(t - from) < 1e-3) return;
        if (stepTarget.current !== null && zoomAnim.current) {
          window.clearTimeout(zoomAnim.current.timer); // retarget: only the last tap commits
          zoomAnim.current = null;
        }
        stepTarget.current = t;
        const rect = el.getBoundingClientRect();
        scheduler.held = true;
        if (!zoomAnim.current) beginLiveZoom(rect.width / 2, rect.height / 2);
        animateLiveZoom(t / zoom, () => {
          stepTarget.current = null;
          scheduler.held = false;
          if (Math.abs(t - zoom) < 1e-3) return endLiveZoom(); // nothing to re-lay out
          zoomAt(t, rect.left + rect.width / 2, rect.top + rect.height / 2);
        });
      },
      [zoom, fitZoom, maxZoom, zoomAt, animateLiveZoom, beginLiveZoom, endLiveZoom, scheduler],
    );

    // ---- page previews (see lib/previews.ts). Every first-pass render leaves one behind for
    // free; idle time prefetches the rest around the reader, leaning the way they're reading.
    // (Not rendered on landing: a small render costs nearly as much as the first pass, which is
    // mostly per-glyph work, so a landing goes straight to the visible pages' canvases.)
    const previews = useRef(new PreviewCache(PREVIEW_CACHE));
    const previewKey = useRef('');
    const [, setPreviewTick] = useState(0);
    const mountedRef = useRef<[number, number]>([1, 0]);
    if (previewKey.current !== `${theme}`) {
      previewKey.current = `${theme}`;
      previews.current.clear();
    }
    useEffect(() => {
      const cache = previews.current;
      return () => cache.clear();
    }, [doc]);
    // ---- thumbs (1.9.1): every page, persisted, painted by the ghost column under the pages
    const thumbs = useRef(new Map<number, string>());
    const thumbFor = useRef('');
    const unsaved = useRef<ThumbRecord[]>([]);
    const [thumbTick, setThumbTick] = useState(0);
    const thumbFlush = useRef(0);
    /** Re-renders the ghost column at most every 400 ms, and never mid-scroll (a re-render then
     * would cost the main thread a frame). */
    const bumpThumbs = useCallback(() => {
      if (thumbFlush.current) return;
      const tryFlush = () => {
        if (scheduler.scrolling || scheduler.held) {
          thumbFlush.current = window.setTimeout(tryFlush, 400);
          return;
        }
        thumbFlush.current = 0;
        setThumbTick((t) => t + 1);
      };
      thumbFlush.current = window.setTimeout(tryFlush, 400);
    }, [scheduler]);
    const saveThumbs = useCallback(() => {
      const batch = unsaved.current;
      unsaved.current = [];
      void putThumbs(batch);
    }, []);
    const storeThumb = useCallback(
      async (n: number, source: HTMLCanvasElement, forTheme: ReaderTheme) => {
        const key = `${book.id}|${forTheme}`;
        if (thumbFor.current !== key || thumbs.current.has(n) || !source.width) return;
        const blob = await encodeJpeg(source, THUMB_W, THUMB_Q);
        if (!blob || thumbFor.current !== key || thumbs.current.has(n)) return;
        thumbs.current.set(n, URL.createObjectURL(blob));
        unsaved.current.push({
          key: `${book.id}|${storedTheme(forTheme)}|${n}`,
          bookId: book.id,
          theme: storedTheme(forTheme),
          page: n,
          blob,
        });
        if (unsaved.current.length >= THUMB_SAVE_EVERY) saveThumbs();
        bumpThumbs();
      },
      [book.id, bumpThumbs, saveThumbs],
    );
    // load the stored thumbs for this book and theme; then draw the missing ones while idle
    const [thumbsLoaded, setThumbsLoaded] = useState('');
    useEffect(() => {
      const key = `${book.id}|${theme}`;
      const map = thumbs.current;
      thumbFor.current = key;
      let cancelled = false;
      getThumbs(book.id, storedTheme(theme)).then((rows) => {
        if (cancelled) return;
        for (const r of rows) if (!map.has(r.page)) map.set(r.page, URL.createObjectURL(r.blob));
        setThumbsLoaded(key);
        setThumbTick((t) => t + 1);
      });
      return () => {
        cancelled = true;
        saveThumbs();
        for (const u of map.values()) URL.revokeObjectURL(u);
        map.clear();
        thumbFor.current = '';
        window.clearTimeout(thumbFlush.current);
        thumbFlush.current = 0;
      };
    }, [book.id, theme, saveThumbs]);

    const storePreview = useCallback(async (n: number, source: HTMLCanvasElement, forTheme: ReaderTheme) => {
      if (previews.current.has(n) || !source.width) return;
      const url = await encodePreview(source, PREVIEW_W);
      if (!url) return;
      // dropped if the theme changed while encoding
      if (forTheme !== propsRef.current.theme || previews.current.has(n)) return URL.revokeObjectURL(url);
      previews.current.set(n, url);
      const [mLo, mHi] = mountedRef.current;
      if (n >= mLo && n <= mHi) setPreviewTick((t) => t + 1);
    }, []);
    /** A page's first pass doubles as its preview: downscaled and encoded later, in idle time. */
    const onPainted = useCallback(
      (n: number, canvas: () => HTMLCanvasElement | null, forTheme: ReaderTheme) => {
        if (previews.current.has(n) && thumbs.current.has(n)) return;
        scheduler.requestIdle(`enc${n}`, 11, async () => {
          const c = canvas();
          if (!c || forTheme !== propsRef.current.theme) return;
          await storeThumb(n, c, forTheme);
          await storePreview(n, c, forTheme);
        });
      },
      [scheduler, storePreview, storeThumb],
    );
    /** The page drawn small (`width` px), in the current theme; null if the theme changed meanwhile. */
    const drawSmall = useCallback(
      async (n: number, width: number, bias = BIAS_LATE): Promise<HTMLCanvasElement | null> => {
        if (!doc) return null;
        const forTheme = propsRef.current.theme;
        if (pool && !pool.broken) {
          const bitmap = await pool.render({ page: n, scale: 1, ratio: 1, width, theme: forTheme, bias }).promise;
          if (!bitmap) return null;
          if (forTheme !== propsRef.current.theme) return (bitmap.close(), null);
          return bitmapCanvas(bitmap, '');
        }
        const p = await doc.getPage(n);
        // needs no size from the table, and never writes one (sizes come from probes only)
        const unit = p.getViewport({ scale: 1 });
        const vp = p.getViewport({ scale: width / unit.width });
        let canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        const task = p.render({ canvas, viewport: vp, background: '#ffffff' });
        try {
          await task.promise;
        } catch {
          canvas.width = 0;
          return null;
        }
        if (forTheme !== propsRef.current.theme) {
          canvas.width = 0;
          return null;
        }
        const imgs = isInverted(forTheme) ? toCanvasSpace(await pageImageMatrices(p, task), vp.transform) : [];
        canvas = tintCanvas(canvas, forTheme, imgs);
        return canvas;
      },
      [doc, pool],
    );
    const renderPreview = useCallback(
      async (n: number, bias?: number) => {
        if (!doc || previews.current.has(n)) return;
        const forTheme = propsRef.current.theme;
        const canvas = await drawSmall(n, PREVIEW_W, bias);
        if (!canvas) return;
        await storeThumb(n, canvas, forTheme);
        await storePreview(n, canvas, forTheme);
        canvas.width = 0;
      },
      [doc, drawSmall, storePreview, storeThumb],
    );
    useEffect(() => {
      if (!doc || !numPages) return;
      let cancelled = false;
      const pending = () => {
        const out: number[] = [];
        const fwd = dirRef.current;
        const ahead = PREVIEW_AHEAD;
        const behind = PREVIEW_BEHIND;
        // nearest first, roughly ahead:behind in proportion
        for (let d = 0; d <= ahead; d++) {
          for (const n of [page + fwd * d, ...(d <= behind && d ? [page - fwd * d] : [])]) {
            if (n < 1 || n > numPages) continue;
            if (previews.current.has(n)) previews.current.touch(n);
            else out.push(n);
          }
        }
        return out;
      };
      const step = async () => {
        for (const n of pending().slice(0, PREVIEW_BATCH)) {
          if (cancelled) return;
          await renderPreview(n);
        }
        if (!cancelled && pending().length) scheduler.requestIdle('preview', 12, step);
      };
      if (pending().length) scheduler.requestIdle('preview', 12, step);
      return () => {
        cancelled = true;
        scheduler.cancelIdle('preview');
      };
    }, [doc, numPages, page, theme, renderPreview, scheduler]);

    // thumbs for the whole book, nearest the reader first, in idle time (ahead of the big previews:
    // a blank page is worse than a soft one)
    useEffect(() => {
      if (!doc || !numPages || thumbsLoaded !== `${book.id}|${theme}`) return;
      let cancelled = false;
      const pending = () => {
        const out: number[] = [];
        for (let d = 0; d < numPages && out.length < THUMB_BATCH; d++)
          for (const n of d ? [page + d, page - d] : [page])
            if (n >= 1 && n <= numPages && !thumbs.current.has(n) && out.length < THUMB_BATCH) out.push(n);
        return out;
      };
      const step = async () => {
        for (const n of pending()) {
          if (cancelled) return;
          const c = await drawSmall(n, THUMB_W).catch(() => null);
          if (!c) continue;
          await storeThumb(n, c, theme);
          c.width = 0;
        }
        if (cancelled) return;
        if (pending().length) scheduler.requestIdle('thumbs', 11.5, step);
        else saveThumbs();
      };
      if (pending().length) scheduler.requestIdle('thumbs', 11.5, step);
      return () => {
        cancelled = true;
        scheduler.cancelIdle('thumbs');
      };
    }, [doc, numPages, page, theme, book.id, thumbsLoaded, drawSmall, storeThumb, saveThumbs, scheduler]);

    /** The scrubber's preview of page `n` (audit M3: the same 720 px previews a fling shows). A
     * missing one is drawn next in line; a newer request replaces one still waiting (null). */
    const scrubWaiting = useRef<((url: string | null) => void) | null>(null);
    const previewUrl = useCallback(
      (n: number) =>
        new Promise<string | null>((resolve) => {
          if (!doc || n < 1 || n > doc.numPages) return resolve(null);
          const hit = previews.current.get(n);
          if (hit) return resolve(hit);
          scrubWaiting.current?.(null);
          scrubWaiting.current = resolve;
          const done = (url: string | null) => {
            if (scrubWaiting.current === resolve) scrubWaiting.current = null;
            resolve(url);
          };
          scheduler.request(
            'scrub',
            pageRef.current,
            BIAS_NOW,
            async () => {
              if (scrubWaiting.current !== resolve) return;
              await renderPreview(n, BIAS_NOW).catch(() => {});
              done(previews.current.get(n) ?? null);
            },
            true,
          );
        }),
      [doc, renderPreview, scheduler],
    );

    // ---- theme change: the visible pages are drawn in the new theme *before* it's applied, then
    // swapped in during the same commit (see PdfPage), so the crossfade lands on finished pages
    // instead of a light page repainting dark a beat later.
    const prepared = useRef(new Map<number, { key: string; canvas: HTMLCanvasElement }>());
    const prepareSeq = useRef(0);
    const prepareTheme = useCallback(
      async (next: ReaderTheme, timeoutMs = 700) => {
        const el = scrollerRef.current;
        if (!doc || !el || !numPages) return;
        for (const v of prepared.current.values()) v.canvas.width = 0;
        prepared.current.clear();
        const view = el.getBoundingClientRect();
        const nums: number[] = [];
        for (const [i, p] of pageRefs.current.entries()) {
          const r = p?.isConnected ? p.getBoundingClientRect() : null;
          if (r && r.bottom > view.top && r.top < view.bottom) nums.push(i + 1);
        }
        // a canvas finishing after the switch (timed out) is freed, not kept
        const seq = ++prepareSeq.current;
        const work = viaGate(() =>
          Promise.all(
            nums.slice(0, 3).map(async (n) => {
              const i = n - 1;
              const scale = scaleOf(i);
              const ratio = firstPassRatio(sizes[i].w, sizes[i].h, scale);
              const canvas = await paint(pool, doc, n, scale, ratio, next, BIAS_NOW).catch(() => null);
              if (!canvas) return;
              if (seq !== prepareSeq.current) canvas.width = 0;
              else prepared.current.set(n, { key: canvasKey(scale, next), canvas });
            }),
          ),
        );
        await Promise.race([work, new Promise((r) => setTimeout(r, timeoutMs))]);
        if (seq === prepareSeq.current) prepareSeq.current++;
      },
      [doc, numPages, scaleOf, sizes, viaGate, pool],
    );

    // ---- detail tiles (1.8.8). The page canvases are capped (2x, 2.2 MP) so scrolling stays cheap,
    // and an iPhone screen is 3x: text drawn at 2x and stretched reads slightly soft. So once the
    // reader is still, the part of each page that's on screen (plus a margin) is drawn again at
    // the full device pixel ratio, placed on whole device pixels so nothing is resampled, and laid
    // over the page canvas. A tile is redrawn only when the view leaves it, and dropped on any
    // zoom or theme change (its pixels would be wrong) or when its page leaves the screen.
    const details = useRef(
      new Map<
        number,
        { key: string; scale: number; canvas: HTMLCanvasElement; x0: number; y0: number; x1: number; y1: number }
      >(),
    );
    const detailGen = useRef(0);
    /** A zoom just landed: the redraw of the screen's tile goes ahead of the page canvases. */
    const detailUrgent = useRef(false);
    const live = useRef({ doc, theme, scaleOf, pool });
    live.current = { doc, theme, scaleOf, pool };
    const dropDetail = useCallback((n: number) => {
      const d = details.current.get(n);
      if (!d) return;
      d.canvas.width = 0;
      d.canvas.height = 0;
      d.canvas.remove();
      details.current.delete(n);
    }, []);
    const clearDetails = useCallback(() => {
      detailGen.current++;
      for (const n of [...details.current.keys()]) dropDetail(n);
    }, [dropDetail]);
    /** 2.0.3.7: a zoom keeps the tiles, stretched to the new size like the page canvas under them,
     * until they're redrawn. Dropping them fell back to the page canvas (2x, 2.2 MP cap) stretched
     * to the new zoom: the text went blurry the moment the fingers lifted. */
    const rescaleDetails = useCallback(() => {
      detailGen.current++; // a tile being drawn at the old zoom is stale
      const { scaleOf: sOf } = live.current;
      for (const [n, d] of details.current) {
        const k = sOf(n - 1) / d.scale;
        if (!Number.isFinite(k) || Math.abs(k - 1) < 1e-6) continue;
        d.x0 *= k;
        d.x1 *= k;
        d.y0 *= k;
        d.y1 *= k;
        d.scale *= k;
        d.canvas.style.left = `${d.x0}px`;
        d.canvas.style.top = `${d.y0}px`;
        d.canvas.style.width = `${d.x1 - d.x0}px`;
        d.canvas.style.height = `${d.y1 - d.y0}px`;
      }
    }, []);
    const refreshDetail = useCallback(() => {
      scheduler.request(
        'detail',
        pageRef.current,
        detailUrgent.current ? BIAS_DETAIL_ZOOM : BIAS_DETAIL,
        async () => {
          const el = scrollerRef.current;
          const { doc: d } = live.current;
          if (!el || !d) return;
          const gen = detailGen.current;
          const stale = () => gen !== detailGen.current || scheduler.scrolling || scheduler.held;
          const dpr = window.devicePixelRatio || 1;
          const view = el.getBoundingClientRect();
          const [mLo, mHi] = mountedRef.current;
          const seen: Array<{ n: number; box: HTMLDivElement; r: DOMRect }> = [];
          for (let n = mLo; n <= mHi; n++) {
            const box = pageRefs.current[n - 1];
            // only live pages (real size): a guessed size would misplace the tile
            if (!box?.isConnected || box.dataset.live === undefined) continue;
            const r = box.getBoundingClientRect();
            if (r.bottom > view.top && r.top < view.bottom && r.right > view.left && r.left < view.right)
              seen.push({ n, box, r });
          }
          for (const n of [...details.current.keys()]) if (!seen.some((v) => v.n === n)) dropDetail(n);
          if (!seen.length) return;
          // margins within the pixel budget
          const wide = Math.max(...seen.map((v) => v.r.width)) > view.width + 1;
          const side = wide ? view.width * DETAIL_SIDE : 0;
          const across = Math.min(view.width + side * 2, Math.max(...seen.map((v) => v.r.width)));
          const tall = DETAIL_PIXELS / (dpr * dpr) / across;
          const margin = Math.max(0, Math.min(view.height * DETAIL_MARGIN, (tall - view.height) / 2));
          // nearest the middle of the screen first
          const mid = (view.top + view.bottom) / 2;
          seen.sort((a, b) => Math.abs((a.r.top + a.r.bottom) / 2 - mid) - Math.abs((b.r.top + b.r.bottom) / 2 - mid));
          for (const { n, box, r } of seen) {
            if (stale()) return;
            const { theme: t, scaleOf: sOf } = live.current;
            const scale = sOf(n - 1);
            const key = `${canvasKey(scale, t)}|${dpr}`;
            // what must be sharp now (on screen), and what to draw (with the margin), in page px
            const need = {
              x0: Math.max(0, view.left - r.left),
              x1: Math.min(r.width, view.right - r.left),
              y0: Math.max(0, view.top - r.top),
              y1: Math.min(r.height, view.bottom - r.top),
            };
            const have = details.current.get(n);
            if (
              have?.key === key &&
              have.x0 <= need.x0 + 0.5 &&
              have.x1 >= need.x1 - 0.5 &&
              have.y0 <= need.y0 + 0.5 &&
              have.y1 >= need.y1 - 0.5
            )
              continue;
            // Whole CSS px inside the page box: layout stores positions in 1/64 px, so a third of a
            // pixel can't be placed exactly, but a whole one can. Page boxes sit on whole px (the
            // track's top padding is rounded in CSS) and iOS scrolls by device pixels, so the tile
            // lands on whole device pixels and is shown 1:1, never resampled.
            const x0 = Math.floor(Math.max(0, need.x0 - side));
            const x1 = Math.min(Math.floor(r.width), Math.ceil(need.x1 + side));
            const y0 = Math.floor(Math.max(0, need.y0 - margin));
            const y1 = Math.min(Math.floor(r.height), Math.ceil(need.y1 + margin));
            if (x1 - x0 < 4 || y1 - y0 < 4) continue;
            const crop = { x: x0, y: y0, w: Math.round((x1 - x0) * dpr), h: Math.round((y1 - y0) * dpr) };
            const canvas = await paint(
              live.current.pool,
              d,
              n,
              scale,
              dpr,
              t,
              detailUrgent.current ? BIAS_DETAIL_ZOOM : BIAS_DETAIL,
              (task) => (scheduler.interrupt = () => task.cancel()),
              stale,
              crop,
            ).catch(() => null);
            scheduler.interrupt = null;
            if (!canvas) return;
            if (stale() || !box.isConnected || live.current.theme !== t) {
              canvas.width = 0;
              return;
            }
            canvas.className = 'pdf-detail';
            canvas.style.left = `${x0}px`;
            canvas.style.top = `${y0}px`;
            canvas.style.width = `${x1 - x0}px`;
            canvas.style.height = `${y1 - y0}px`;
            box.insertBefore(canvas, box.querySelector(':scope > .textLayer'));
            dropDetail(n);
            details.current.set(n, { key, scale, canvas, x0, y0, x1, y1 });
          }
          detailUrgent.current = false;
        },
        true,
      );
    }, [scheduler, dropDetail]);
    // a theme change makes every tile wrong: drop them before the frame paints
    useLayoutEffect(() => {
      clearDetails();
      if (ready) refreshDetail();
    }, [theme, ready, clearDetails, refreshDetail]);
    // a zoom or rotation: stretch them until they're redrawn, and redraw the screen's first
    const zoomSeen = useRef({ zoom, availW });
    useLayoutEffect(() => {
      if (zoomSeen.current.zoom === zoom && zoomSeen.current.availW === availW) return;
      zoomSeen.current = { zoom, availW };
      rescaleDetails();
      detailUrgent.current = true;
      if (ready) refreshDetail();
    }, [zoom, availW, ready, rescaleDetails, refreshDetail]);
    useEffect(() => () => clearDetails(), [doc, clearDetails]);
    // a page that goes live after the reader stopped (a long jump waits on its real size)
    useEffect(() => {
      if (ready) refreshDetail();
    }, [range, sizes, ready, refreshDetail]);
    refreshDetailRef.current = refreshDetail;

    const getPageText = useCallback(
      async (n: number): Promise<string> => {
        if (!doc || n < 1 || n > doc.numPages) throw new Error('No such page');
        return viaGate(async () =>
          pageTextFromItems((await (await doc.getPage(n)).getTextContent()).items as Array<{ str?: string }>),
        );
      },
      [doc, viaGate],
    );

    useImperativeHandle(
      ref,
      () => ({
        goToPage: (n, frac) => goToPage(n, false, frac),
        getDocument: () => doc,
        previewUrl,
        getPageText,
        zoom: stepZoom,
        getOutline: async () => {
          if (!doc) return [];
          if (outline) return outline;
          const o = await viaGate(() => readOutline(doc), BIAS_LATE);
          setOutline(o);
          return o;
        },
        prepareTheme,
      }),
      [goToPage, previewUrl, getPageText, doc, stepZoom, outline, prepareTheme, viaGate],
    );

    // ---- keyboard
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        if ((e.target as HTMLElement)?.closest?.('input, textarea')) return;
        if (e.key === 'ArrowRight' || e.key === 'PageDown') next();
        else if (e.key === 'ArrowLeft' || e.key === 'PageUp') prev();
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [next, prev]);

    /** 2.0.3.7: where the page lands once a pinch to `r` × the zoom is laid out, as a shift from
     * where the preview has it. The preview scales around the fingers; the layout then centres the
     * text column at the default zoom and keeps the page's edges inside the scroll range. The
     * spring back used to stop at the fingers and the layout moved the page after it (a sideways
     * jump of up to a dozen px as the fingers lifted); now it springs to where the page lands. */
    const landing = useRef<(r: number) => { dx: number; dy: number }>(() => ({ dx: 0, dy: 0 }));
    landing.current = (r: number) => {
      const el = scrollerRef.current;
      const track = trackRef.current;
      const pageEl = pageRefs.current[pageRef.current - 1];
      if (!el || !track || !pageEl || !numPages) return { dx: 0, dy: 0 };
      const [ox, oy] = track.style.transformOrigin.split(' ').map((v) => parseFloat(v) || 0);
      const toDefault = zoom * r <= fitZoom * 1.001;
      const vw = el.clientWidth;
      const vh = el.clientHeight;
      // the page on screen in the preview
      const pw = pageEl.offsetWidth * r;
      const pl = ox + r * (pageEl.offsetLeft - ox) - el.scrollLeft;
      const pt = oy + r * (pageEl.offsetTop - oy) - el.scrollTop;
      let left: number;
      if (toDefault && fitZoom > 1 && textBox) left = safeMid - ((textBox.x0 + textBox.x1) / 2) * pw;
      else {
        const wideAt = geo.maxW * r + PAD * 2 + sideInsets > vw; // see `wide`
        const tw = wideAt ? Math.max(vw, geo.maxW * r) : vw;
        const side = wideAt ? 0 : PAD;
        const at = side + (wideAt ? 0 : insets.l) + (tw - side * 2 - (wideAt ? 0 : sideInsets) - pw) / 2; // centred in the track
        left = at - Math.min(Math.max(0, at - pl), Math.max(0, tw - vw));
      }
      const { tops } = geo;
      const p = pageRef.current - 1;
      const cs = getComputedStyle(track);
      const padT = parseFloat(cs.paddingTop) || 0;
      const at = padT + (tops[p] - p * GAP) * r + p * GAP;
      const total = padT + (tops[numPages] - numPages * GAP) * r + numPages * GAP + (parseFloat(cs.paddingBottom) || 0);
      const top = at - Math.min(Math.max(0, at - pt), Math.max(0, total - vh));
      return { dx: Math.round(left - pl), dy: Math.round(top - pt) };
    };

    // ---- pinch to zoom. While the fingers move, the only work per touch event is one transform on
    // the track (a compositor-only change, see beginLiveZoom; the render queue is held so pdf.js
    // never draws mid-gesture). Past the limits it rubber-bands; on release it springs back on the
    // compositor, then the page is laid out once at the new zoom and re-rendered sharp.
    useEffect(() => {
      const el = scrollerRef.current!;
      // m: the fingers' midpoint at the start, e: where it is now (two fingers also pan the box)
      let pinch: { dist: number; mx: number; my: number; ex: number; ey: number } | null = null;
      let scale = 1;
      let frame = 0;
      let painted = 0;
      let stepEnd = 0; // when the last step's glide finishes
      let shown = 1; // the scale the last step glides to
      const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
      const bounds = () => {
        const z = zoomRef.current;
        return { lo: limitsRef.current.min / z, hi: limitsRef.current.max / z };
      };
      const onStart = (e: TouchEvent) => {
        fingersDown.current = e.touches.length;
        // 2.0.6.1: any second finger starts a pinch: mid-pan, mid-fling, or a third finger's
        // touch arriving first (the first two fingers make the pinch)
        if (e.touches.length < 2 || pinch) return;
        // a zoom still landing commits now, and its layout lands before this pinch measures (or
        // the layout effect would clear this pinch's preview a moment later)
        if (zoomAnim.current) flushSync(() => zoomAnim.current?.done());
        const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const rect = el.getBoundingClientRect();
        pinch = { dist: dist(e.touches) || 1, mx, my, ex: mx, ey: my };
        scale = 1;
        shown = 1;
        painted = 0;
        scheduler.held = true;
        beginLiveZoom(mx - rect.left, my - rect.top);
        setLiveZoom(1);
      };
      // 2.0.3.6: iOS Safari runs page JavaScript and touch events at 60 Hz even on a 120 Hz
      // screen, so a scale written once a frame only moves 60 times a second. Each step is
      // instead a linear transition over the time since the last one: the compositor draws the
      // in-between frames at the display's rate and the zoom glides from step to step. A new
      // step starts from wherever the last one had got to, so nothing jumps.
      const paint = (t: number) => {
        frame = 0;
        if (!pinch) return;
        const dt = painted ? Math.min(34, Math.max(8, t - painted)) : 0;
        painted = t;
        stepEnd = performance.now() + dt;
        shown = scale;
        setLiveZoom(scale, dt, true);
      };
      const onMove = (e: TouchEvent) => {
        // No preventDefault: `touch-action: pan-x pan-y` already stops Safari's page zoom, and a
        // non-passive touchmove would make every scroll gesture wait on the main thread.
        if (e.touches.length < 2) return;
        if (!pinch) return onStart(e); // a pinch whose touchstart we didn't see
        pinch.ex = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        pinch.ey = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const { lo, hi } = bounds();
        scale = rubberBand(dist(e.touches) / pinch.dist, lo, hi);
        // coalesce to one style write per frame, however fast the touch events arrive
        if (!frame) frame = requestAnimationFrame(paint);
      };
      const onEnd = (e: TouchEvent) => {
        fingersDown.current = e.touches.length;
        if (!pinch || e.touches.length >= 2) return;
        const { ex: mx, ey: my } = pinch;
        pinch = null;
        cancelAnimationFrame(frame);
        frame = 0;
        const { lo, hi } = bounds();
        const end = Math.min(hi, Math.max(lo, scale));
        const release = () => (scheduler.held = false);
        if (Math.abs(end - 1) < 0.03) {
          // nothing to change (or pinched out at the default): spring back to where it was
          animateLiveZoom(1, () => {
            endLiveZoom();
            release();
          });
          return;
        }
        const { dx, dy } = landing.current(end);
        const commit = () => {
          release();
          // 2.0.6: the spot under the fingers is where the preview shows it, not where the
          // unscaled column has it: if the fingers panned the box mid-pinch, those differ by the
          // pan × (zoom - 1), pages apart after a big pinch. Invert the track's transform.
          const track = trackRef.current;
          const rect = el.getBoundingClientRect();
          const [ox, oy] = (track?.style.transformOrigin ?? '').split(' ').map((v) => parseFloat(v) || 0);
          const at = track?.style.transform
            ? {
                x: ox + (mx - rect.left + el.scrollLeft - dx - ox) / end,
                y: oy + (my - rect.top + el.scrollTop - dy - oy) / end,
              }
            : undefined;
          zoomAt(zoomRef.current * end, mx, my, at); // the transform is cleared in the layout effect
        };
        if (Math.abs(end - scale) > 1e-3 || dx || dy) return animateLiveZoom(end, commit, dx, dy);
        if (Math.abs(end - shown) > 1e-4) {
          // the last move hadn't been painted yet: one more short step, not a snap at the layout
          stepEnd = performance.now() + 16;
          setLiveZoom(end, 16, true);
        }
        // let the last step's glide finish first (it starts a frame after it's written), or the
        // layout snaps over what's left of it
        const track = trackRef.current;
        if (!track || stepEnd - performance.now() < -50) return commit();
        let fired = false;
        const finish = () => {
          if (fired) return;
          fired = true;
          track.removeEventListener('transitionend', finish);
          window.clearTimeout(zoomAnim.current?.timer);
          zoomAnim.current = null;
          commit();
        };
        track.addEventListener('transitionend', finish);
        const wait = Math.max(0, stepEnd - performance.now()) + 50;
        zoomAnim.current = { timer: window.setTimeout(finish, wait), done: finish };
      };
      const stopGesture = (e: Event) => e.preventDefault();
      el.addEventListener('touchstart', onStart, { passive: true });
      el.addEventListener('touchmove', onMove, { passive: true });
      el.addEventListener('touchend', onEnd, { passive: true });
      el.addEventListener('touchcancel', onEnd, { passive: true });
      el.addEventListener('gesturestart', stopGesture);
      return () => {
        cancelAnimationFrame(frame);
        el.removeEventListener('touchstart', onStart);
        el.removeEventListener('touchmove', onMove);
        el.removeEventListener('touchend', onEnd);
        el.removeEventListener('touchcancel', onEnd);
        el.removeEventListener('gesturestart', stopGesture);
      };
    }, [zoomAt, scheduler, beginLiveZoom, setLiveZoom, endLiveZoom, animateLiveZoom]);

    // ---- taps: the shell toggles the reader bars
    const lastSelectionAt = useRef(0);
    useEffect(() => {
      const onSel = () => {
        const s = document.getSelection();
        if (s && !s.isCollapsed) lastSelectionAt.current = Date.now();
      };
      document.addEventListener('selectionchange', onSel);
      return () => document.removeEventListener('selectionchange', onSel);
    }, []);
    const onClick = () => {
      const s = document.getSelection();
      if ((s && !s.isCollapsed) || Date.now() - lastSelectionAt.current < 500) return;
      props.onTap();
    };

    // stable so memoized pages don't re-render on every parent render
    const registerPage = useCallback((i: number, el: HTMLDivElement | null) => {
      pageRefs.current[i] = el;
    }, []);

    const [lo, hi] = range;
    /** Live: near the current page *and* its real size is known (audit M2). Until then the box shows
     * its preview at the guessed size, so a long jump paints at once. */
    const isActive = (n: number) => n >= lo && n <= hi && !!sizes[n - 1]?.real;

    // real sizes for the live range, ahead of its canvases (one task, all pages at once)
    useEffect(() => {
      if (!doc || !numPages) return;
      const need: number[] = [];
      for (let n = Math.max(1, lo); n <= Math.min(numPages, hi); n++) if (!sizes[n - 1]?.real) need.push(n);
      if (!need.length) return;
      scheduler.request('sizes', pageRef.current, BIAS_SIZE, async () => {
        const vps = await Promise.all(need.map(async (n) => [n, (await doc.getPage(n)).getViewport({ scale: 1 })] as const));
        for (const [n, v] of vps) reportSize(n, v.width, v.height);
      });
    }, [doc, numPages, lo, hi, sizes, reportSize, scheduler]);

    // Only the boxes around the current page (plus the live canvas range) are mounted, so a zoom
    // re-lays out a fixed number of pages however long the PDF is: ~17 boxes, spacers stand in for
    // the rest.
    const mountLo = Math.max(1, Math.min(lo, mountAt - MOUNT_AROUND));
    const mountHi = Math.min(numPages, Math.max(hi, mountAt + MOUNT_AROUND));
    /** Left offset that centres the text column in the safe area at the default zoom. */
    const fitShift = (w: number) => (fitting && textBox ? Math.round(safeMid - ((textBox.x0 + textBox.x1) / 2) * w) : undefined);
    const sideInsets = insets.l + insets.r;
    /** 2.0.6: once the pages are wider than the screen, the track is exactly as wide as the widest
     * page (no side padding), so a pan stops at the page's edge instead of showing the
     * background beside it. */
    const wide = !fitting && geo.maxW + PAD * 2 + sideInsets > viewport.w;
    mountedRef.current = [mountLo, mountHi];

    const pageNodes: React.ReactNode[] = [];
    if (ready)
      for (let i = mountLo - 1; i < mountHi; i++) {
        const n = i + 1;
        const { w, h } = cssSize(i);
        pageNodes.push(
          <PdfPage
            key={n}
            index={i}
            register={registerPage}
            doc={doc!}
            num={n}
            baseW={sizes[i].w}
            baseH={sizes[i].h}
            width={w}
            height={h}
            scale={scaleOf(i)}
            active={isActive(n)}
            theme={theme}
            preview={previews.current.get(n) ?? thumbs.current.get(n)}
            scheduler={scheduler}
            onPainted={onPainted}
            prepared={prepared.current}
            pool={pool}
            shift={fitShift(w)}
          />,
        );
      }

    // Spacers look like a column of blank pages, so a fast fling past the mounted boxes still
    // shows pages (exact for uniform PDFs, close enough for mixed ones until it settles).
    // Spacers hold the scroll length of the unmounted pages; the ghost column under them draws
    // those pages (with their thumbs).
    const spacer = (height: number) =>
      !ready || height <= 0 ? null : <div aria-hidden className="pdf-spacer" style={{ height }} />;
    const ghostLayout = useMemo(
      () => ({ heights: geo.heights, widths: geo.widths, shifts: geo.widths.map((w) => fitShift(w)) }),
      // eslint-disable-next-line react-hooks/exhaustive-deps -- fitShift reads only these
      [geo, fitting, textBox, safeMid],
    );

    return (
      <div
        className={`relative h-full w-full pdf-theme-${theme}${fitting ? ' fit-text' : ''}`}
        style={{ background: 'var(--reader-bg)' }}
      >
        <div ref={scrollerRef} onClick={onClick} className={`pdf-scroller pdf-scrolled${atDefault ? '' : ' pdf-zoomed'}`}>
          <div
            ref={trackRef}
            className={`pdf-track${wide ? ' pdf-wide' : ''}`}
            style={{ width: fitting ? viewport.w : wide ? Math.max(viewport.w, geo.maxW) : viewport.w }}
          >
            {ready && <GhostColumn layout={ghostLayout} thumbs={thumbs.current} tick={thumbTick} bg={PAGE_BG[theme]} />}
            {ready && spacer(geo.tops[mountLo - 1])}
            {pageNodes}
            {ready && spacer(geo.tops[numPages] - geo.tops[mountHi])}
          </div>
          <div ref={extentRef} className="pdf-extent" aria-hidden />
        </div>

        <div ref={insetProbe} className="safe-probe" aria-hidden />
        {!doc && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-accent border-t-transparent" />
          </div>
        )}
      </div>
    );
  }),
);

export default PdfReader;

// ---------------------------------------------------------------------------

/**
 * Every page of the book as a plain box with its thumb (1.9.1), laid out exactly like the real
 * column (same heights, gaps, padding and alignment) in a layer under it. Mounted pages paint
 * over their ghost; everywhere else, however far a fling goes, the ghost shows the page. It
 * re-renders only when the layout or the set of thumbs changes, never on a scroll.
 */
const GhostColumn = memo(function GhostColumn({
  layout,
  thumbs,
  bg,
}: {
  layout: { heights: number[]; widths: number[]; shifts: Array<number | undefined> };
  thumbs: Map<number, string>;
  tick: number;
  bg: string;
}) {
  return (
    <div className="pdf-ghosts" aria-hidden>
      {layout.heights.map((h, i) => {
        const url = thumbs.get(i + 1);
        return (
          <div
            key={i}
            className="pdf-ghost"
            style={{
              height: h,
              width: layout.widths[i],
              marginLeft: layout.shifts[i],
              backgroundColor: bg,
              backgroundImage: url ? `url(${url})` : undefined,
            }}
          />
        );
      })}
    </div>
  );
});

interface PageProps {
  index: number;
  register: (index: number, el: HTMLDivElement | null) => void;
  doc: PDFDocumentProxy;
  num: number;
  /** Real size at scale 1 (a page is only active once the size table knows it). */
  baseW: number;
  baseH: number;
  width: number;
  height: number;
  scale: number;
  active: boolean;
  theme: ReaderTheme;
  /** Blob URL of this page's preview, painted under the canvas (and instead of it while none). */
  preview: string | undefined;
  scheduler: RenderScheduler;
  onPainted: (num: number, canvas: () => HTMLCanvasElement | null, theme: ReaderTheme) => void;
  /** Canvases already drawn for a theme that's about to apply (see prepareTheme). */
  prepared: Map<number, { key: string; canvas: HTMLCanvasElement }>;
  /** Fit text: left offset that centres the text column; the margins hang off screen, clipped. */
  shift?: number;
  /** 2.0: draws the canvas in a worker, at any time (even mid-scroll); placed one per frame. */
  pool: RenderPool | null;
}

/**
 * A page box at its final CSS size. While active it holds a canvas (stretched to the box, so a
 * zoom or rotation shows the old bitmap scaled on the GPU until the re-render lands) and a
 * text layer. pdf.js positions text-layer spans in percentages scaled by --total-scale-factor,
 * so the text layer only needs that variable updated on zoom, not a re-render.
 */
// memo: during a scroll the parent re-renders (current page, range); untouched pages must not.
const PdfPage = memo(function PdfPage({
  index,
  register,
  doc,
  num,
  baseW,
  baseH,
  width,
  height,
  scale,
  active,
  theme,
  preview,
  scheduler,
  onPainted,
  prepared,
  shift,
  pool,
}: PageProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const rendered = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const textDone = useRef(false);

  const fit = useRef({ w: 1, h: 1 });
  fit.current = { w: (baseW * scale) / width, h: (baseH * scale) / height };
  /** Puts a finished canvas in the box, freeing the one it replaces. */
  const place = (box: HTMLDivElement, canvas: HTMLCanvasElement, key: string) => {
    // The box is floored to whole px; the page (and its detail tile, and the text layer) is not.
    // Stretching the bitmap to the box shrank it by up to a pixel, so text jumped as a tile landed
    // on top (1.8.9). Sized in % of the box, it still stretches with a live zoom.
    const f = fit.current;
    canvas.style.width = `${f.w * 100}%`;
    canvas.style.height = `${f.h * 100}%`;
    const old = rendered.current?.canvas;
    box.prepend(canvas);
    if (old) {
      old.width = 0;
      old.remove();
    }
    rendered.current = { key, canvas };
  };

  // theme change: take the canvas drawn ahead for this page, in the same commit as the theme
  useLayoutEffect(() => {
    const box = boxRef.current;
    const hit = prepared.get(num);
    if (!box || !active || !hit) return;
    prepared.delete(num);
    if (hit.key !== canvasKey(scale, theme)) return void (hit.canvas.width = 0);
    place(box, hit.canvas, hit.key);
    onPainted(num, () => rendered.current?.canvas ?? null, theme);
  }, [theme, scale, active, num, prepared, onPainted]);

  // canvas: one pass (capped at 2x DPR / 2.2 MP) via the main queue. It covers the whole page and
  // is what a scroll shows; the parent's detail tiles sharpen what's on screen once it settles.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const queueKey = `c${num}`;
    if (!active) {
      scheduler.cancel(queueKey);
      if (rendered.current) {
        // free the bitmap right away: iOS counts canvas memory until the element is collected
        rendered.current.canvas.width = 0;
        rendered.current.canvas.height = 0;
        rendered.current.canvas.remove();
        rendered.current = null;
      }
      return;
    }
    const key = canvasKey(scale, theme);
    if (rendered.current?.key === key) return;
    let cancelled = false;
    if (pool) {
      const h = pool.render({ page: num, scale, ratio: firstPassRatio(baseW, baseH, scale), theme, bias: BIAS_CANVAS });
      void h.promise.then((bitmap) => {
        if (!bitmap) return;
        if (cancelled) return bitmap.close();
        scheduler.place(() => {
          if (cancelled) return bitmap.close();
          place(box, bitmapCanvas(bitmap), key);
          onPainted(num, () => rendered.current?.canvas ?? null, theme);
        });
      });
      return () => {
        cancelled = true;
        h.cancel();
      };
    }
    let renderTask: { cancel(): void } | null = null;
    scheduler.request(queueKey, num, BIAS_CANVAS, async () => {
      if (cancelled) return;
      const ratio = firstPassRatio(baseW, baseH, scale);
      const canvas = await drawPage(
        doc,
        num,
        scale,
        ratio,
        theme,
        (t) => (renderTask = t),
        () => cancelled,
      );
      if (!canvas) return;
      place(box, canvas, key);
      onPainted(num, () => rendered.current?.canvas ?? null, theme);
    });
    return () => {
      cancelled = true;
      scheduler.cancel(queueKey);
      renderTask?.cancel();
    };
  }, [active, scale, theme, num, baseW, baseH, doc, scheduler, onPainted, pool]);

  // text layer (scale-independent)
  useEffect(() => {
    const tl = textRef.current;
    if (!tl) return;
    if (!active) {
      tl.replaceChildren();
      textDone.current = false;
      return;
    }
    if (textDone.current) return;
    let cancelled = false;
    let layer: InstanceType<typeof pdfjs.TextLayer> | null = null;
    // TextLayer measures every span (measureText + DOM writes), so it goes through the
    // scheduler too: it never runs mid-scroll and never alongside a canvas render.
    const key = `t${num}`;
    scheduler.request(key, num, BIAS_TEXT, async () => {
      if (cancelled) return;
      const p = await doc.getPage(num);
      const content = await p.getTextContent();
      if (cancelled) return;
      layer = new pdfjs.TextLayer({ textContentSource: content, container: tl, viewport: p.getViewport({ scale: 1 }) });
      await layer.render();
      if (cancelled) return;
      const end = document.createElement('div');
      end.className = 'endOfContent';
      tl.append(end);
      textDone.current = true;
    });
    return () => {
      cancelled = true;
      scheduler.cancel(key);
      layer?.cancel();
    };
  }, [active, num, doc, scheduler]);

  return (
    <div
      ref={(el) => {
        boxRef.current = el;
        register(index, el);
      }}
      className="pdf-page"
      data-page={num}
      data-live={active ? '' : undefined}
      role="group"
      aria-roledescription="page"
      aria-label={`Page ${num}`}
      style={{
        width,
        height,
        marginLeft: shift,
        backgroundColor: PAGE_BG[theme],
        backgroundImage: preview ? `url(${preview})` : undefined,
        backgroundSize: '100% 100%',
        ['--total-scale-factor' as string]: scale,
        ['--scale-factor' as string]: scale,
      }}
    >
      <div ref={textRef} className="textLayer" />
    </div>
  );
});

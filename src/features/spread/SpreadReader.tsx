/**
 * 2.1 Spread mode: the book's text set as pages you turn, sideways. Each run of a few PDF pages
 * (never across a chapter start) is typeset into one section of CSS columns; a column is a page
 * of the book, one per screen in portrait and two side by side on a wide screen. A section ends
 * on a full page: it borrows the start of the next run to fill its last page, and the next
 * section starts where that page stops. Sections are laid out ahead of the reader (one each
 * way) and dropped from the DOM two away.
 *
 * Turning (Kiron's feel): tap the outer quarter of either side (2.1.3.11), or swipe; the page follows the
 * finger (one transform per frame) and lands on Kiron's slide curve. The middle shows the
 * reader bars. No pinch for text size (2.1.1.1): the stepper sets it. 2.7: pinching closed draws
 * the page back and opens the gallery, the book's pages on a wall (Gallery.tsx).
 *
 * Text comes from the render workers (extract.ts), so building a page never stalls the main
 * thread on pdf.js; figures and scans are crops drawn there with the theme baked in.
 */
import {
  Suspense,
  forwardRef,
  lazy,
  memo,
  startTransition,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { pdfjs, type PDFDocumentProxy } from '../../lib/pdfjs';
import { RenderPool, bitmapCanvas } from '../../lib/renderPool';
import { tintCanvas } from '../../lib/tint';
import { WORDS_CACHE, getThumbs, putThumbs, wallTheme, wordsKey, type ThumbRecord } from '../../db/libraryDb';
import { pageImageMatrices, toCanvasSpace } from '../../lib/pageImages';
import { readOutline } from '../../lib/outline';
import { pageTextFromItems } from '../../lib/terms';
import { prefersReducedMotion } from '../../hooks/useFocusTrap';
import { clearTextSelection } from '../../hooks/useTextSelection';
import { haptic } from '../../lib/haptics';
import { HapticSwitch } from '../../components/HapticSwitch';
import { chapterLevel, chapterTitleAt } from '../../lib/chapters';
import type { OutlineItem, ReaderHandle, ReaderProps } from '../../components/readerTypes';
import type { ReaderTheme } from '../../types';
import type { PageFlow, TextBlock } from './extract';
import { flowOf } from './flowPage';
import type { EpubBook } from '../epub/epub';
import { addPage, setBookWords, type BookWords } from './vocab';
import type { GalleryHandle, GalleryProps } from './Gallery';
import { HOME, Mover, fitInto, scaledAbout, type Box } from './flight';
import { openingPages } from './wall';
import {
  atColumnTop,
  cmpPos,
  columnCount,
  columnOfPos,
  pageColumns,
  posAtColumn,
  posFromY,
  setHyphenator,
  keepTogether,
  splitAtColumns,
  typeset,
  yFromPos,
  type Geometry,
  type Pos,
} from './book';

/** 2.1.2.3: the book's words (see vocab.ts), read once in the background and kept per book in
 * Cache Storage (not IndexedDB: no schema change). */
async function savedWords(id: string): Promise<BookWords | null> {
  try {
    const r = await (await caches.open(WORDS_CACHE)).match(wordsKey(id));
    return r ? ((await r.json()) as BookWords) : null;
  } catch {
    return null;
  }
}
async function saveWords(id: string, w: BookWords) {
  try {
    await (await caches.open(WORDS_CACHE)).put(wordsKey(id), new Response(JSON.stringify(w)));
  } catch {
    /* no Cache Storage: read again next time */
  }
}
async function readWords(d: PDFDocumentProxy, alive: () => boolean): Promise<BookWords | null> {
  const acc: BookWords = { words: {}, pairs: {}, total: 0 };
  let broke = false;
  for (let n = 1; n <= d.numPages; n++) {
    if (!alive()) return null;
    try {
      const page = await d.getPage(n);
      const tc = await page.getTextContent();
      broke = addPage(acc, tc.items.filter((it) => 'str' in it) as Parameters<typeof addPage>[1], broke);
      page.cleanup();
    } catch {
      broke = false;
    }
    // a breath every few pages, so turning stays smooth while it reads
    if (n % 8 === 0) await new Promise((r) => setTimeout(r, 16));
  }
  return acc;
}

/** 2.7: loaded on the first pinch */
const Gallery = lazy(() => import('./Gallery'));
const NO_CHAPTERS: OutlineItem[] = [];

/** PDF pages per section (fewer at a chapter's end). Small, so a book opens fast. */
const CHUNK = 6;
/** Loads Literata (roman and italic) before any layout; a font that's missing still lets it go. */
const loadBookFont = () =>
  Promise.race([
    Promise.all(['400 19px "Owl Literata"', 'italic 400 19px "Owl Literata"'].map((f) => document.fonts?.load(f))).catch(
      () => null,
    ),
    new Promise((r) => setTimeout(r, 3000)),
  ]);
/** 2.1.2.1: English text gets its soft hyphens from TeX's patterns (iOS left justified lines
 * unhyphenated, with wide gaps between words); other languages are left to CSS. */
const loadHyphens = async (lang: string) => {
  if (lang !== 'en') return setHyphenator(null);
  try {
    const { hyphenateSync } = await import('hyphen/en-us');
    setHyphenator((s) => hyphenateSync(s, { minWordLength: 6 }));
  } catch {
    setHyphenator(null);
  }
};

/** Kiron's "slide in" curve; a page turn takes this long. */
const TURN_MS = 340;
/** A tap this far in from either edge (fraction of the width) turns the page; the middle shows the bars. */
const TURN_ZONE = 0.25;
const TURN_EASE = 'cubic-bezier(.22,.8,.24,1)';
/** 2.4: the shortest landing, for a page already nearly over when the finger lifts. */
const TURN_MIN_MS = 160;
/** 2.4.1: a finger that lands on a moving page and stays this long catches it (holds it still).
 * A quicker touch is a tap: the turn runs on and the tap's own turn takes over from where the page
 * is, so rapid taps never freeze the page between them (the spine "stuck" at a quarter, pranjal). */
const CATCH_MS = 100;

/**
 * 2.4: how a turn lands from where the page is now. A full turn (a tap) is Kiron's curve as before.
 * Part of a turn takes less time (by the square root of what's left), and a finger lifted while
 * moving hands its speed to the page: the curve starts at that speed, so a flick never slows down
 * the moment it's let go. `v` is the track's speed toward the target, px per ms.
 */
function landing(dist: number, vw: number, v: number): { ms: number; ease: string } {
  const d = Math.abs(dist);
  if (d < 1 || vw <= 0) return { ms: TURN_MIN_MS, ease: TURN_EASE };
  const ms = Math.round(Math.min(TURN_MS, Math.max(TURN_MIN_MS, TURN_MS * Math.sqrt(d / vw))));
  // starting slope of TURN_EASE (0.8 / 0.22), in "the whole distance per the whole duration"
  const k = (Math.max(0, v) * ms) / d;
  if (k <= 0.8 / 0.22) return { ms, ease: TURN_EASE };
  // steeper first control point, the same 0.8 rise: the curve leaves at the finger's speed
  return { ms, ease: `cubic-bezier(${(0.8 / Math.min(k, 16)).toFixed(3)},.8,.24,1)` };
}
/** Line height, in text sizes. 2.5.5.1 (pranjal: Sans needs room to breathe): a sans has no serifs
 * to lead the eye along the line, so it gets more air between lines */
const LINE = { serif: 1.5, sans: 1.65 } as const;

/** 2.2 hold the folio this long (no haptic before it), then riffle. */
const HOLD_MS = 280;
/** 2.2.1 book riffle: px of travel per page near home, where it starts to speed up, and how
 * quickly (pages = d / RIFFLE_PX + ((d - RIFFLE_EASY) / RIFFLE_FAR)^2): 80 px = 5 pages,
 * 200 px about 17, 400 px about 53. */
const RIFFLE_PX = 16;
const RIFFLE_EASY = 80;
const RIFFLE_FAR = 60;
/** A page flicks over in this long while riffling. */
const RIFFLE_MS = 120;
/** 2.2.7: the book's draw back and return (`.sp-book` transition in index.css). */
const BOOK_MS = 320;
/** 2.7 gallery: let go with the page drawn back this far (or closing fast) and the gallery opens */
const PINCH_OPEN = 0.82;
/** ...or let go past this while still closing at this speed (scale per ms: a fifth in 100 ms) */
const PINCH_FLICK = 0.92;
const PINCH_FLICK_V = -0.002;
/** the smallest the page gets under the fingers */
const PINCH_MIN = 0.3;
/** 2.7.1: the page flies into its frame on the wall (and the wall comes up around it), and back out */
const FLY_IN_MS = 420;
const WALL_IN_MS = 260;
const FLY_OUT_MS = 400;
/** the page hands over to its picture in the frame */
const HAND_MS = 160;
/** Page pictures kept for the scrub card and the gallery (least recently used go first). */
const PREVIEWS_MAX = 240;
/** 2.7.2: new page pictures are written to IndexedDB this many at a time (and when the gallery closes) */
const KEEP_EVERY = 24;
/** 2.7.2: resting on a page this long, the worker draws the gallery's pictures around it */
const REST_MS = 1200;
/** ...and only once Spread's own work is done (a preview the gallery or the scrub card asks for is -10) */
const REST_BIAS = 40;

interface Sec {
  start: Pos;
  /** where the next section starts (exclusive end of this one) */
  end: Pos;
  /** the book's end is in this section */
  last: boolean;
  /** global screen index of its first screen, and how many it has */
  first: number;
  screens: number;
  /** 2.2: each screen's folio, for the page shuttle's card */
  folios: number[];
  wrap: HTMLDivElement | null;
  flow: HTMLDivElement | null;
}

type Props = ReaderProps;

const SpreadReader = memo(
  forwardRef<ReaderHandle, Props>(function SpreadReader(props, ref) {
    const { data, theme } = props;
    const fontPx = props.textSize ?? 19;
    /** 2.5.5: the typeface (Settings); `.sp-view[data-face]` sets it, and a change lays the book out again */
    const face = props.typeface === 'sans' ? 'sans' : 'serif';
    const propsRef = useRef(props);
    propsRef.current = props;

    const viewRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const probeRef = useRef<HTMLDivElement>(null);
    const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
    /** 2.5: an EPUB instead of a PDF: its pages are made from its text (features/epub) */
    const [epub, setEpub] = useState<EpubBook | null>(null);
    const epubRef = useRef(epub);
    epubRef.current = epub;
    const isEpub = props.book.format === 'epub';
    const [pool, setPool] = useState<RenderPool | null | undefined>(undefined);
    const [outline, setOutline] = useState<OutlineItem[] | null>(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    const [busy, setBusy] = useState(true);
    const [lang, setLang] = useState('en');

    // ---- the book: one copy on the main thread (outline, page text) and one in a render worker
    useEffect(() => {
      if (!isEpub) return;
      let cancelled = false;
      let opened: EpubBook | null = null;
      void (async () => {
        try {
          const { openEpub } = await import('../epub/epub');
          const e = await openEpub(data);
          if (cancelled) return e.dispose();
          opened = e;
          await loadBookFont();
          await loadHyphens(e.lang);
          if (cancelled) return;
          setLang(e.lang);
          setPool(null); // no render workers: an EPUB's pictures are images, not page crops
          setOutline(e.outline);
          setEpub(e);
        } catch (err) {
          console.error(err);
          if (!cancelled) propsRef.current.onError("This EPUB couldn't be opened. It may be damaged or DRM-protected.");
        }
      })();
      return () => {
        cancelled = true;
        opened?.dispose();
      };
    }, [data, isEpub]);
    useEffect(() => {
      if (isEpub) return;
      let cancelled = false;
      let loaded: PDFDocumentProxy | null = null;
      const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) });
      task.promise.then(
        async (d) => {
          if (cancelled) return void d.destroy();
          loaded = d;
          // 2.1.0.2: Spread's typeface first, or pages are measured in a stand-in font
          await loadBookFont();
          const o = await readOutline(d).catch(() => []);
          const meta = await d.getMetadata().catch(() => null);
          const l = (meta?.info as { Language?: string } | undefined)?.Language;
          if (cancelled) return;
          const lg = l && /^[a-z]{2}/i.test(l) ? l.slice(0, 2).toLowerCase() : 'en';
          await loadHyphens(lg);
          if (cancelled) return;
          setLang(lg);
          setOutline(o);
          setDoc(d);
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
    }, [data, isEpub]);
    useEffect(() => {
      if (!doc) return;
      let cancelled = false;
      let opened: RenderPool | null = null;
      void RenderPool.open(data, 1, 1, () => {}).then((p) => {
        if (cancelled) return p?.destroy();
        opened = p;
        if (p) p.onBroken = () => !cancelled && setPool(null);
        setPool(p);
      });
      return () => {
        cancelled = true;
        opened?.destroy();
      };
    }, [doc, data]);
    const numPages = doc?.numPages ?? epub?.flows.length ?? 0;
    const ready = !!(doc || epub);

    // ---- screen size
    useEffect(() => {
      const el = viewRef.current!;
      const measure = () =>
        setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      measure();
      return () => ro.disconnect();
    }, []);

    // ---- page flows, cached; from the worker when there is one
    const flows = useRef(new Map<number, Promise<PageFlow | null>>());
    const flowsDone = useRef(new Map<number, PageFlow>());
    // 2.1.2.3: the book's words; when they arrive, pages are read again and laid out at the same spot
    const [wordsGen, setWordsGen] = useState(0);
    useEffect(() => {
      if (!doc) return;
      let alive = true;
      const id = propsRef.current.book.id;
      void (async () => {
        let w = await savedWords(id);
        if (!w) {
          w = await readWords(doc, () => alive);
          if (w) void saveWords(id, w);
        }
        if (!alive || !w) return;
        setBookWords(w);
        if (pool && !pool.broken) pool.broadcast({ type: 'words', words: w });
        flows.current.clear();
        setWordsGen((g) => g + 1);
      })();
      return () => {
        alive = false;
        setBookWords(null);
        pool?.broadcast({ type: 'words', words: null });
      };
    }, [doc, pool]);
    const getFlow = useCallback(
      (n: number): Promise<PageFlow | null> => {
        if (epub) {
          const flow = epub.flows[n - 1];
          if (!flow) return Promise.resolve(null);
          let f = flows.current.get(n);
          if (!f) {
            // 2.5: a picture's size first, so the page is laid out once, at its final height
            const pics = flow.blocks.filter((b) => b.k === 'fig' && b.src && !b.iw);
            f = Promise.all(
              pics.map(async (b) => {
                if (b.k !== 'fig' || !b.src) return;
                const sz = await epub.size(b.src);
                [b.iw, b.ih] = sz ? [sz.w, sz.h] : [0, 0];
              }),
            ).then(() => {
              flowsDone.current.set(n, flow);
              return flow;
            });
            flows.current.set(n, f);
          }
          return f;
        }
        if (!doc || n < 1 || n > doc.numPages) return Promise.resolve(null);
        let f = flows.current.get(n);
        if (!f) {
          const viaPool = pool && !pool.broken;
          f = (viaPool ? pool.flow(n, 0) : doc.getPage(n).then(flowOf))
            .catch(() => null)
            .then((x) => {
              const flow = x ?? { page: n, blocks: [] };
              flowsDone.current.set(n, flow);
              return flow;
            });
          flows.current.set(n, f);
        }
        return f;
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps -- wordsGen: flows read again with the book's words
      [doc, epub, pool, wordsGen],
    );

    // ---- chunks: CHUNK pages, restarting at each chapter
    const chapters = useRef(new Set<number>());
    useEffect(() => {
      chapters.current = new Set((outline ?? []).filter((o) => o.depth === 0 && o.page > 1).map((o) => o.page));
      // 2.5: each of an EPUB's documents starts a new page, as it does in any e-reader
      for (const st of epub?.starts ?? []) if (st > 1) chapters.current.add(st);
    }, [outline, epub]);
    const chunkEnd = useCallback(
      (page: number) => {
        const starts = [1, ...[...chapters.current].sort((a, b) => a - b)];
        let s = 1;
        for (const c of starts) if (c <= page) s = c;
        const next = starts.find((c) => c > page) ?? numPages + 1;
        const end = s + Math.floor((page - s) / CHUNK) * CHUNK + CHUNK - 1;
        return Math.min(end, next - 1, numPages);
      },
      [numPages],
    );
    const chunkStart = useCallback((page: number) => {
      let s = 1;
      for (const c of chapters.current) if (c <= page && c > s) s = c;
      return s + Math.floor((page - s) / CHUNK) * CHUNK;
    }, []);

    // ---- geometry
    const geo = useRef<Geometry & { lh: number; vw: number; top: number; left: number }>({
      colW: 0,
      colH: 0,
      pitch: 0,
      cols: 1,
      font: 19,
      lh: 19 * LINE.serif,
      vw: 0,
      top: 0,
      left: 0,
    });
    const computeGeo = useCallback(() => {
      const cs = probeRef.current ? getComputedStyle(probeRef.current) : null;
      const inset = (k: string) => (cs ? parseFloat(cs.getPropertyValue(k)) || 0 : 0);
      const it = inset('padding-top');
      const ib = inset('padding-bottom');
      const il = inset('padding-left');
      const ir = inset('padding-right');
      const { w, h } = size;
      // portrait only (pranjal, 2.1): one page per screen; a rotated phone shows it centred
      const cols = 1;
      const half = w / cols;
      const mx = Math.round(Math.min(56, Math.max(22, half * 0.065)));
      const lh = fontPx * LINE[face];
      // clear of iOS's edge blur at the top (rule 28), and of the home indicator at the foot
      const top = Math.max(Math.ceil(it * 1.45) + 14, 30);
      const bottom = Math.max(ib, 12) + 22;
      // whole lines, so every page's last line sits on the same baseline
      const colH = Math.max(lh * 4, Math.floor((h - top - bottom) / lh) * lh);
      const room = w - Math.max(mx, il + 12) - Math.max(mx, ir + 12);
      // a line no longer than a book's (about 70 characters), however wide the screen
      const colW = Math.floor(Math.min(room, fontPx * 34));
      const sideL = Math.max(mx, il + 12) + Math.floor((room - colW) / 2);
      geo.current = {
        colW,
        colH,
        pitch: half,
        cols,
        font: fontPx,
        lh,
        vw: w,
        top: top + Math.floor((h - top - bottom - colH) / 2),
        left: sideL,
      };
    }, [size, fontPx, face]);

    // ---- 2.2 page shuttle: the folio's grip (44 pt and more around it) and the card
    const gripRef = useRef<HTMLDivElement>(null);
    /** 2.7.3: the pinch's switch (a tick as the pinch will open the gallery) */
    const pinchHxRef = useRef<HTMLDivElement>(null);
    const cardRef = useRef<HTMLDivElement>(null);
    const levelRef = useRef<OutlineItem[]>([]);
    useEffect(() => {
      levelRef.current = chapterLevel(outline ?? []);
    }, [outline]);
    const placeGrip = () => {
      const el = gripRef.current;
      if (!el) return;
      const g = geo.current;
      const right = Math.min(g.vw, g.left + g.colW + 20);
      // at least 48 px tall, even without a home indicator under it
      const top = Math.min(g.top + g.colH - 2, (viewRef.current?.clientHeight ?? 0) - 48);
      Object.assign(el.style, { left: `${right - 96}px`, width: '96px', top: `${top}px`, bottom: '0px' });
    };

    // ---- sections
    const screen = useRef(0);
    const chain = useRef<Sec[]>([]);
    // read by the e2e tests: the laid-out sections and the screen on show
    useEffect(() => {
      (window as unknown as { __owlSpread?: unknown }).__owlSpread = { chain, screen, flows: flowsDone };
    }, []);
    const gen = useRef(0); // bumps on every relayout; stale builds drop their work
    const themeRef = useRef(theme);
    themeRef.current = theme;

    const newFlowEl = () => {
      const g = geo.current;
      const wrap = document.createElement('div');
      wrap.className = 'sp-sec';
      const flow = document.createElement('div');
      flow.className = 'sp-flow';
      flow.lang = lang;
      // 2.7.5.2: an Arabic or Hebrew EPUB's lines run right to left (its columns, and turns, don't)
      if (epubRef.current?.rtl) flow.dataset.dir = 'rtl';
      Object.assign(flow.style, {
        top: `${g.top}px`,
        left: `${g.left}px`,
        width: `${g.colW}px`,
        height: `${g.colH}px`,
        columnWidth: `${g.colW}px`,
        columnGap: `${g.pitch - g.colW}px`,
        fontSize: `${g.font}px`,
        lineHeight: `${g.lh}px`,
      });
      // 2.1.3.15: a chapter opens about a fifth of the way down its page, in whole lines
      const lh = g.lh;
      flow.style.setProperty('--sp-sink', `${Math.max(1, Math.round((g.colH * 0.2) / lh)) * lh}px`);
      wrap.appendChild(flow);
      return { wrap, flow };
    };

    /** 2.1.3.15: each page's folio (the page number the bars show) at the outer foot, in the margin
     * below the columns, so the typesetting and every position stay exactly as they were.
     * 2.1.3.19 (pranjal): no running head over the page; it works in print, not on a phone. */
    const furnish = (wrap: HTMLDivElement, flow: HTMLDivElement, keep: number, next: Pos, g: typeof geo.current) => {
      const frag = document.createDocumentFragment();
      const folios: number[] = [];
      for (let k = 0; k < keep; k++) {
        const top = posAtColumn(flow, k, g.pitch);
        const after = (k + 1 < keep ? posAtColumn(flow, k + 1, g.pitch) : null) ?? next;
        const from = top?.page ?? after.page;
        const folio = Math.min(numPages, Math.max(from, after.b === 0 && after.c === 0 ? after.page - 1 : after.page));
        const x = k * g.pitch + g.left;
        const f = document.createElement('div');
        f.className = 'sp-folio';
        f.textContent = String(folio);
        folios.push(folio);
        Object.assign(f.style, { left: `${x}px`, width: `${g.colW}px`, top: `${g.top + g.colH}px` });
        frag.appendChild(f);
      }
      wrap.appendChild(frag);
      return folios;
    };

    /** Lays out a section: from `start`, to `end` when known, else to its run's end (plus the
     * next run's start, to fill the last page). */
    const build = useCallback(
      async (start: Pos, end: Pos | null, g0: number, upTo?: Pos): Promise<Sec | null> => {
        const g = geo.current;
        const last = end ? (end.b === 0 && end.c === 0 ? end.page - 1 : end.page) : chunkEnd(start.page);
        const look = !end && last < numPages && !chapters.current.has(last + 1);
        const pages: number[] = [];
        for (let n = start.page; n <= last + (look ? 1 : 0); n++) pages.push(n);
        const fl = (await Promise.all(pages.map(getFlow))).filter(Boolean) as PageFlow[];
        if (g0 !== gen.current) return null;
        const { wrap, flow } = newFlowEl();
        wrap.style.visibility = 'hidden';
        // 2.2.7: measured at full size. Every page cut below reads the lines' client rects against
        // the page width; inside the riffle's book (scale 0.9) they came out 10% short, so
        // paragraphs were cut at the wrong lines and their words came out in the wrong order.
        stageRef.current!.appendChild(wrap);
        typeset(flow, fl, chapters.current, start, end, g);
        keepTogether(flow, g.pitch); // 2.1.3.6: headings with their text, pictures with their captions
        splitAtColumns(flow, g.pitch); // 2.1.2.9: iOS highlights a selection only in a paragraph's first column
        const n = columnCount(flow, g.pitch);
        let keep = n;
        let next: Pos = end ?? { page: last + 1, b: 0, c: 0 };
        if (look) {
          const B: Pos = { page: last + 1, b: 0, c: 0 };
          const bcol = columnOfPos(flow, B, g.pitch);
          keep = bcol < 0 ? n : atColumnTop(flow, B) ? bcol : bcol + 1;
          if (keep === 0) {
            // 2.2: nothing of this run is left before the next one starts (the last section ended
            // at its final words). Kept as an empty page, it ended where it began and every later
            // section was the same empty page: the book stopped there. Start at the next run.
            wrap.remove();
            const b = await build(B, null, g0);
            return b && { ...b, start };
          }
          if (g.cols === 2 && keep % 2) keep++;
          if (keep >= n) {
            keep = n;
            next = { page: last + 2, b: 0, c: 0 };
          } else next = posAtColumn(flow, keep, g.pitch) ?? { page: last + 2, b: 0, c: 0 };
        }
        if (upTo) {
          // 2.4.4: only the pages that start before `upTo` (where the section after this one starts)
          for (let k = 1; k < keep; k++) {
            const top = posAtColumn(flow, k, g.pitch);
            if (top && cmpPos(top, upTo) >= 0) {
              keep = g.cols === 2 && k % 2 ? k + 1 : k;
              next = (keep < n && posAtColumn(flow, keep, g.pitch)) || next;
              break;
            }
          }
        }
        keep = Math.max(1, keep);
        const folios = furnish(wrap, flow, keep, next, g);
        const screens = Math.ceil(keep / g.cols);
        wrap.style.width = `${screens * g.vw}px`;
        return { start, end: next, last: next.page > numPages, first: 0, screens, folios, wrap, flow };
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [chunkEnd, numPages, getFlow, lang],
    );

    const place = (s: Sec) => {
      leaves(chain.current);
      if (s.wrap) {
        if (s.wrap.parentNode !== trackRef.current) trackRef.current?.appendChild(s.wrap); // from the stage
        s.wrap.style.transform = `translateX(${s.first * geo.current.vw}px)`;
        s.wrap.style.visibility = '';
      }
    };
    const secAt = (k: number) => chain.current.find((s) => k >= s.first && k < s.first + s.screens) ?? null;

    // ---- figures and scan strips: crops drawn in the theme
    const drawSec = useCallback(
      async (s: Sec, th: ReaderTheme, into?: Map<HTMLElement, HTMLCanvasElement>) => {
        if (!s.flow) return;
        if (epub) {
          // 2.5: an EPUB's pictures as they are, in every theme (rule 40)
          const pics = [...s.flow.querySelectorAll<HTMLElement>('figure.sp-pic')].filter((f) => !f.firstChild);
          await Promise.all(
            pics.map(async (fig) => {
              const u = await epub.url(fig.dataset.src!);
              if (!u || fig.firstChild) return;
              const img = new Image();
              img.alt = '';
              img.decoding = 'async';
              img.draggable = false;
              img.src = u;
              await img.decode().catch(() => {});
              fig.replaceChildren(img);
            }),
          );
          return;
        }
        if (!doc) return;
        const figs = [...s.flow.querySelectorAll<HTMLElement>('figure.sp-fig')];
        const dpr = Math.min(3, window.devicePixelRatio || 1);
        await Promise.all(
          figs.map(async (fig) => {
            if (!into && fig.dataset.theme === th) return;
            const n = +(fig.dataset.p ?? fig.dataset.pg)!;
            const [x0, y0, x1] = fig.dataset.rect!.split(',').map(Number);
            const flow = flowsDone.current.get(n);
            const pw = flow?.width ?? 600;
            const ph = flow?.height ?? 800;
            const w = parseFloat(fig.style.width);
            const h = parseFloat(fig.style.height);
            const scale = w / ((x1 - x0) * pw);
            const ratio = Math.min(dpr, Math.sqrt(5e6 / Math.max(1, w * h)));
            const one = async (pg: number, crop: { x: number; y: number; w: number; h: number }) => {
              if (pool && !pool.broken) {
                const bmp = await pool.render({ page: pg, scale, ratio, theme: th, crop, bias: -5 }).promise;
                return bmp ? bitmapCanvas(bmp, 'sp-img') : null;
              }
              return drawCrop(doc, pg, scale, ratio, crop, th).catch(() => null);
            };
            let canvas: HTMLCanvasElement | null = null;
            if (fig.dataset.parts) {
              // 2.5.5.2: a picture across a page break: each page's half, drawn one under the other
              const halves = fig.dataset.parts.split(';').map((t) => t.split(',').map(Number));
              canvas = document.createElement('canvas');
              canvas.className = 'sp-img';
              canvas.setAttribute('aria-hidden', 'true');
              canvas.width = Math.round(w * ratio);
              canvas.height = Math.round(h * ratio);
              const ctx = canvas.getContext('2d')!;
              let at = 0;
              const drawn = await Promise.all(
                halves.map(([pg, hx0, hy0, , hy1]) => {
                  const f = flowsDone.current.get(pg);
                  const top = at;
                  const hh = (hy1 - hy0) * (f?.height ?? ph) * scale;
                  at += hh;
                  const crop = {
                    x: hx0 * (f?.width ?? pw) * scale,
                    y: hy0 * (f?.height ?? ph) * scale,
                    w: canvas!.width,
                    h: Math.ceil(hh * ratio),
                  };
                  return one(pg, crop).then((c) => [c, Math.round(top * ratio)] as const);
                }),
              );
              if (drawn.some(([c]) => !c)) return;
              for (const [c, y] of drawn) ctx.drawImage(c!, 0, y);
            } else {
              const crop = { x: x0 * pw * scale, y: y0 * ph * scale, w: Math.round(w * ratio), h: Math.round(h * ratio) };
              canvas = await one(n, crop);
            }
            if (!canvas) return;
            if (into) into.set(fig, canvas);
            else {
              fig.replaceChildren(canvas);
              fig.dataset.theme = th;
            }
          }),
        );
      },
      [doc, epub, pool],
    );

    // ---- position
    /** 2.7: the book is drawn back under a pinch (scaled): its lines' rects can't be read (rule 39) */
    const pinched = useRef(false);
    /** 2.7.4: two fingers are down in a pinch; main-thread picture work waits for them to lift */
    const pinchHold = useRef<{ p: Promise<void>; free: () => void } | null>(null);
    const pinchSlots = useRef(Promise.resolve());
    const pinchSlot = () => {
      if (!pinchHold.current) return Promise.resolve();
      const turn = pinchSlots.current.then(() => new Promise<void>((r) => requestAnimationFrame(() => window.setTimeout(r, 0))));
      pinchSlots.current = turn;
      return turn;
    };
    const reportLater = useRef<boolean | null>(null);
    const report = useCallback(
      (turned: boolean) => {
        if (pinched.current) {
          reportLater.current = !!reportLater.current || turned;
          return;
        }
        const s = secAt(screen.current);
        if (!s?.flow || !numPages) return;
        const g = geo.current;
        // after a relayout the spot being read is the one asked for, not the new screen's top
        // (which sits a little before it): saving the top would creep back on every relayout
        const top = posAtColumn(s.flow, (screen.current - s.first) * g.cols, g.pitch) ?? s.start;
        const pos = anchorRef.current ?? top;
        posRef.current = pos;
        const page = Math.min(numPages, pos.page);
        const y = yFromPos(flowsDone.current.get(page), pos);
        // the page number shown is the page this screen ends on (scrub to 10, read "Page 10")
        const col = (screen.current - s.first) * g.cols;
        const after = (col + 1 < s.screens * g.cols ? posAtColumn(s.flow, col + 1, g.pitch) : null) ?? s.end;
        const shown = Math.min(numPages, Math.max(page, after.b === 0 && after.c === 0 ? after.page - 1 : after.page));
        const p = propsRef.current;
        p.onLocation({
          fraction: numPages > 1 ? (page - 1 + y) / numPages : 1,
          page: shown,
          pageCount: numPages,
          label: `Page ${shown} of ${numPages}`,
        });
        const ry = Math.round(y * 1000) / 1000;
        p.onProgressChange({
          pdfPage: page,
          pdfY: ry,
          spot: { page, b: pos.b, c: pos.c, y: ry },
          percentage: Math.round((page / numPages) * 1000) / 10,
          ...(epubRef.current && { flow: epubRef.current.flow }),
        });
        if (turned) p.onPageTurn();
        restRef.current();
      },

      [numPages],
    );
    const reportRef = useRef(report);
    reportRef.current = report;
    const posRef = useRef<Pos | null>(null);
    const anchorRef = useRef<Pos | null>(null);

    /** Where the track was last sent (the end of a running turn, not where it is now). */
    const trackX = useRef(0);
    const animating = useRef(false);
    const setTrack = (x: number, animate: boolean, ms = TURN_MS, ease = TURN_EASE) => {
      const t = trackRef.current;
      if (!t) return;
      t.style.transition = animate && !prefersReducedMotion() ? `transform ${ms}ms ${ease}` : 'none';
      t.style.transform = `translate3d(${-x}px,0,0)`;
      trackX.current = x;
    };
    /** 2.4: where the track is on screen right now, mid-turn too. */
    const liveX = () => {
      const t = trackRef.current;
      if (!t || !animating.current) return trackX.current;
      const m = getComputedStyle(t).transform;
      return m && m !== 'none' ? -new DOMMatrixReadOnly(m).m41 : trackX.current;
    };
    /** 2.4: lands the track on `x` from where it is, carrying the finger's speed `v` (px/ms, track direction). */
    const landTrack = (x: number, v = 0) => {
      const from = trackX.current;
      const l = landing(x - from, geo.current.vw, Math.sign(x - from) * v);
      setTrack(x, true, l.ms, l.ease);
      return l.ms;
    };

    /** Lays out the neighbours of the current section and drops sections two away. */
    const tending = useRef(false);
    /** 2.4.4: a call that came while tending runs once it's done (a turn's landing must be seen) */
    const tendAgain = useRef(false);
    const tendAfter = useRef(false);
    const tendRef = useRef<() => Promise<void>>(async () => {});
    const tend = useCallback(async () => {
      if (tending.current) {
        tendAgain.current = true;
        return;
      }
      tending.current = true;
      const g0 = gen.current;
      try {
        for (let guard = 0; guard < 4; guard++) {
          if (g0 !== gen.current) return;
          // 2.7.1: no laying out while the page is under a pinch or flying to or from the gallery
          // (it's the GPU's moment); `unpinch` tends once the page is back in place
          if (pinched.current) {
            tendAfter.current = true;
            return;
          }
          const ch = chain.current;
          const cur = secAt(screen.current);
          if (!cur) return;
          const i = ch.indexOf(cur);
          // 2.4.4: a section built backward (below) ends where its own pages run out, past where
          // the section after it starts. Once a turn heads into it, the sections after it are laid
          // out again from its end, so the book pages run on without a short page between (pranjal:
          // a paragraph stopped after four lines and went on over the page). The page turning away
          // is then already the one that follows. The old pages stay up until the new ones are in.
          const nx = ch[i + 1];
          if (nx && cmpPos(cur.end, nx.start) !== 0) {
            const old = ch.splice(i + 1);
            const b = await build(cur.end, null, g0);
            for (const s of old) s.wrap?.remove();
            if (!b || g0 !== gen.current) return;
            b.first = cur.first + cur.screens;
            ch.push(b);
            place(b);
            void drawSec(b, themeRef.current);
            continue;
          }
          // mount what's next to the reader, forward first
          const want = [ch[i + 1], ch[i - 1]].filter((s): s is Sec => !!s && !s.wrap);
          if (want.length) {
            const s = want[0];
            const b = await build(s.start, s.end, g0);
            if (!b || g0 !== gen.current) return;
            s.wrap = b.wrap;
            s.flow = b.flow;
            s.folios = b.folios;
            place(s);
            void drawSec(s, themeRef.current);
            continue;
          }
          if (i === ch.length - 1 && !cur.last) {
            const b = await build(cur.end, null, g0);
            if (!b || g0 !== gen.current) return;
            b.first = cur.first + cur.screens;
            ch.push(b);
            place(b);
            void drawSec(b, themeRef.current);
            continue;
          }
          if (i === 0 && cmpPos(cur.start, { page: 1, b: 0, c: 0 }) > 0) {
            // the run before the page this section starts on (it takes in this page's start)
            const startPage = chunkStart(Math.max(1, cur.start.page - 1));
            // 2.4.4: laid out as if read on, not stopped at `cur.start`. Stopped there, its last
            // page held only what came before that PDF page's first word, and the rest of the
            // paragraph started a fresh page. Now its last page is full; when it runs past
            // `cur.start`, `cur` is laid out again from its end as a turn heads into it (above).
            let b = await build({ page: startPage, b: 0, c: 0 }, null, g0, cur.start);
            if (b && cmpPos(b.end, cur.start) < 0) {
              b.wrap?.remove();
              b = await build({ page: startPage, b: 0, c: 0 }, cur.start, g0);
            }
            if (!b || g0 !== gen.current) return;
            b.last = false;
            b.first = cur.first - b.screens;
            ch.unshift(b);
            place(b);
            void drawSec(b, themeRef.current);
            continue;
          }
          break;
        }
        // drop the DOM of sections two or more away (their bounds stay, to rebuild them exactly)
        const ch = chain.current;
        const cur = secAt(screen.current);
        const i = cur ? ch.indexOf(cur) : -1;
        ch.forEach((s, k) => {
          if (Math.abs(k - i) > 1 && s.wrap) {
            s.wrap.remove();
            s.wrap = s.flow = null;
          }
        });
      } finally {
        tending.current = false;
        if (tendAgain.current) {
          tendAgain.current = false;
          window.setTimeout(() => void tendRef.current(), 0);
        }
      }
    }, [build, chunkStart, drawSec]);
    tendRef.current = tend;

    /** Lays the book out afresh with `target` on screen (open, jump, new text size or screen). */
    const openAt = useCallback(
      async (target: Pos) => {
        if (!ready || !size.w || !trackRef.current) return;
        const g0 = ++gen.current;
        computeGeo();
        placeGrip();
        setBusy(true);
        const page = Math.min(Math.max(1, target.page), numPages);
        const s = await build({ page: chunkStart(page), b: 0, c: 0 }, null, g0);
        if (!s || g0 !== gen.current) return;
        for (const old of chain.current) old.wrap?.remove();
        chain.current = [s];
        // 2.5.3: whatever the exact spot does, the screen is on the saved page: a spot that isn't found
        // (columnOfPos falls back to the section's start or the next mark) is kept to that page's columns
        const pitch = geo.current.pitch;
        let want = columnOfPos(s.flow!, { ...target, page }, pitch);
        const span = pageColumns(s.flow!, page, pitch);
        if (span) want = Math.min(span[1], Math.max(span[0], want));
        const col = Math.max(0, Math.min(s.screens * geo.current.cols - 1, want));
        s.first = 0;
        place(s);
        screen.current = Math.floor(col / geo.current.cols);
        setTrack(screen.current * geo.current.vw, false);
        await drawSec(s, themeRef.current);
        if (g0 !== gen.current) return;
        setBusy(false);
        anchorRef.current = { ...target, page };
        report(false);
        void tend();
      },
      [ready, numPages, size.w, computeGeo, build, chunkStart, drawSec, report, tend],
    );

    // first open, at the saved spot (or the one handed over from Classic)
    const opened = useRef(false);
    useEffect(() => {
      if (!ready || pool === undefined || outline === null || !size.w) return;
      const p = propsRef.current;
      const { progress } = p.book;
      const ep = epubRef.current;
      // 2.5.1: an EPUB saved in another page cut (a newer Owl cuts pages differently) opens at the
      // start of the chapter its page now falls in
      const moved = !!ep && !!progress.flow && progress.flow !== ep.flow;
      const saved = moved
        ? { page: ep.starts.filter((n) => n <= (progress.pdfPage ?? 1)).pop() ?? 1, y: 0 }
        : { page: progress.pdfPage ?? 1, y: progress.pdfY ?? 0 };
      const at = p.startAt ?? saved;
      const target = opened.current && posRef.current ? posRef.current : null;
      opened.current = true;
      const page = Math.min(Math.max(1, at.page), numPages);
      // 2.4: the exact spot saved last time, while Classic hasn't moved since
      const sp = progress.spot;
      const exact = !p.startAt && !moved && sp && sp.page === page && sp.y === (progress.pdfY ?? 0) ? sp : null;
      if (target) void openAt(target);
      else if (exact) void openAt({ page, b: exact.b, c: exact.c });
      else void getFlow(page).then((f) => openAt(f ? posFromY(f, at.y) : { page, b: 0, c: 0 }));
      // re-runs on a new text size, typeface or screen size: same place, new pages
    }, [ready, numPages, pool, outline, size.w, size.h, fontPx, face, openAt, getFlow]);

    // ---- 2.7 gallery: the book's pages on a wall (Gallery.tsx), opened by a pinch.
    // 2.7.1 (pranjal: it stuttered; "use the phone's graphics engine"). The wall is hung while the
    // fingers are still closing (out of sight, so it's laid out and drawn before anything moves);
    // when they let go, the page itself flies into its frame as the wall comes up around it, and a
    // page picked flies back out the same way once Spread has laid it out underneath. Only the GPU
    // works while anything moves (flight.ts, Learnings 55).
    const [gallery, setGallery] = useState<{
      current: number;
      aspect: number;
      shown: boolean;
      live: boolean;
      /** 2.7.4: hung ahead while reading, not painted */
      rest: boolean;
      warm: ReadonlySet<number>;
    } | null>(null);
    const galleryNow = useRef(gallery);
    galleryNow.current = gallery;
    const galleryRef = useRef<GalleryHandle>(null);
    /** the gallery is open, or a page is flying into or out of it: Spread takes no touches or keys */
    const galleryOn = useRef(false);
    /** the page on show when the gallery was hung (its frame is where the page lands) */
    const galleryAt = useRef(1);
    /** a page is flying in, or out */
    const flying = useRef(false);
    /** settles once the hung gallery is laid out */
    const hung = useRef<{ done: Promise<void>; resolve: () => void } | null>(null);
    const bookMover = useRef<Mover | null>(null);
    /** 2.7.2: the opening pages' early draws, let go if the wall is taken down */
    const warming = useRef<AbortController | null>(null);
    /** 2.7.2: the worker's order before the wall was hung (Spread's own) */
    const rankWas = useRef<{ pool: RenderPool; was: RenderPool['ranker'] } | null>(null);
    /** the folio of the screen on show */
    const folioNow = () => {
      const s = secAt(screen.current);
      return s?.folios[screen.current - s.first] ?? posRef.current?.page ?? 1;
    };
    /** every frame the shape of this page (a book's pages are one size); an EPUB's, a book page's */
    const wallAspect = () => {
      const f = flowsDone.current.get(posRef.current?.page ?? 1);
      return f?.width && f?.height && !epubRef.current ? f.width / f.height : 2 / 3;
    };
    /**
     * The wall hung out of sight, under a pinch that may yet open it. 2.7.4 (pranjal: the pinch
     * still wasn't smooth): building 600 frames and laying them out mid-pinch held the main
     * thread, which drives every step of the pinch, so the page froze and jumped. The wall is now
     * hung `atRest` (after the reader has rested on a page and its pictures are drawn), and a pinch
     * only re-aims it at the page on show.
     */
    const hangGallery = (atRest = false) => {
      const aspect = wallAspect();
      const at = folioNow();
      if (atRest) {
        const g = galleryNow.current;
        if (g && (!g.rest || (g.current === at && g.aspect === aspect))) return;
        const warm = openingPages(at, numPages, aspect, window.innerWidth, window.innerHeight);
        const next = { current: at, aspect, shown: false, live: false, rest: true, warm: new Set(warm) };
        startTransition(() => setGallery(next));
        return;
      }
      let resolve!: () => void;
      const done = new Promise<void>((r) => (resolve = r));
      hung.current = { done, resolve };
      galleryAt.current = at;
      // 2.7.2: the pages the wall opens on are drawn from now, while the fingers close and the page
      // flies (in the worker, nearest first: rule 1 holds pdf.js on the main thread only), so they're
      // in their frames when the wall comes up; kept ones come straight from storage
      const warm = openingPages(galleryAt.current, numPages, aspect, window.innerWidth, window.innerHeight);
      if (pool && !pool.broken) {
        rankWas.current ??= { pool, was: pool.ranker };
        pool.ranker = { current: galleryAt.current, dir: 1 };
      }
      warming.current?.abort();
      const ac = (warming.current = new AbortController());
      if (!epubRef.current) for (const n of warm) void previewUrl(n, ac.signal);
      const next = { current: galleryAt.current, aspect, shown: false, live: false, rest: false, warm: new Set(warm) };
      // laid out in slices between the pinch's frames, never one long task
      startTransition(() => setGallery(next));
    };
    const hangRef = useRef(hangGallery);
    hangRef.current = hangGallery;
    // 2.7.2: resting on a page, the worker draws the pictures the gallery would open on (one at a
    // time, after Spread's own work, each once: they're kept), so even a book's first pinch opens
    // onto its pages. A touch lets the rest go, so a turn waits behind one picture at most.
    const rest = useRef<{ timer: number; ac: AbortController | null }>({ timer: 0, ac: null });
    const restless = () => {
      window.clearTimeout(rest.current.timer);
      rest.current.ac?.abort();
      rest.current.ac = null;
    };
    const onRest = () => {
      restless();
      rest.current.timer = window.setTimeout(async () => {
        if (pinched.current || galleryOn.current) return;
        const ac = (rest.current.ac = new AbortController());
        if (!epubRef.current && pool && !pool.broken) {
          const store = keptForRef.current(themeRef.current);
          await store.ready;
          for (const n of openingPages(folioNow(), numPages, wallAspect(), window.innerWidth, window.innerHeight)) {
            if (ac.signal.aborted) return;
            if (store.blobs.has(n) || previews.current.has(n)) continue;
            await previewUrl(n, ac.signal, REST_BIAS);
          }
        }
        // 2.7.4: then the wall itself, out of sight, with those pictures in their frames
        if (ac.signal.aborted || pinched.current || galleryOn.current) return;
        hangRef.current(true);
      }, REST_MS);
    };
    const restRef = useRef(onRest);
    restRef.current = onRest;
    const restlessRef = useRef(restless);
    useEffect(() => restless, []);
    const onGalleryReady = useCallback(() => hung.current?.resolve(), []);
    /** 2.7.2: the worker draws the pictures nearest the middle of the screen first */
    const onGalleryCentre = useCallback(
      (page: number) => {
        if (pool && !pool.broken) pool.ranker = { current: page, dir: 1 };
      },
      [pool],
    );
    /** `keep` (2.7.4): a pinch that sprang back leaves the wall hung, out of sight, for the next one */
    const dropGallery = (keep = false) => {
      hung.current = null;
      setGallery((x) => (keep && x && !x.live ? { ...x, shown: false, rest: true } : null));
      warming.current?.abort();
      warming.current = null;
      // (refs only: leaveGallery holds the first render's dropGallery)
      if (rankWas.current) rankWas.current.pool.ranker = rankWas.current.was;
      rankWas.current = null;
      keepNow.current();
    };
    /** The book lifted for a flight: its own layer, moved from its top left corner, on the table. */
    const liftBook = (overWall: boolean) => {
      const view = viewRef.current;
      const el = view?.querySelector<HTMLElement>('.sp-book');
      if (!view || !el) return null;
      el.style.willChange = 'transform';
      el.style.transformOrigin = '0 0';
      // the table and the book's shadow come at once: their CSS transitions would repaint the whole
      // screen every frame for 0.32 s
      el.style.transition = view.style.transition = 'none';
      if (overWall) el.style.zIndex = '46'; // over the gallery (z 45), which is under the same root
      view.dataset.pinch = '';
      pinched.current = true;
      return (bookMover.current ??= new Mover(el));
    };
    /** The page full size again, in place, and the table gone; a report the pinch held back goes out now. */
    const unpinch = () => {
      const view = viewRef.current;
      const el = view?.querySelector<HTMLElement>('.sp-book');
      bookMover.current?.clear();
      if (el) el.style.willChange = el.style.transformOrigin = el.style.zIndex = '';
      if (view) {
        delete view.dataset.pinch;
        // the transitions come back once the table is gone without them (two frames: rAF runs before
        // the frame's style)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (pinched.current) return;
            view.style.transition = '';
            if (el) el.style.transition = '';
          }),
        );
      }
      pinched.current = false;
      const later = reportLater.current;
      reportLater.current = null;
      if (later !== null) reportRef.current(later);
      if (tendAfter.current) {
        tendAfter.current = false;
        void tendRef.current();
      }
    };
    const unpinchRef = useRef(unpinch);
    unpinchRef.current = unpinch;

    /** The fingers let go drawn back far enough: the page flies from `from` into its frame. */
    const flyIn = async () => {
      const mover = bookMover.current;
      const view = viewRef.current;
      galleryOn.current = flying.current = true;
      // the picture the page hands over to, drawn while it flies (shared with its frame's own ask)
      const pic = epubRef.current ? null : previewUrl(galleryAt.current);
      // hung by now unless the pinch was very quick (its slices are still being laid out)
      const ok = await Promise.race([hung.current?.done.then(() => true), new Promise((r) => setTimeout(r, 1500, false))]);
      const g = galleryRef.current;
      const root = g?.root;
      if (!ok || !mover || !view || !g || !root || !galleryOn.current) {
        galleryOn.current = flying.current = false;
        dropGallery();
        if (mover) void mover.to(HOME, 280).then(() => unpinchRef.current());
        return;
      }
      const reduce = prefersReducedMotion();
      const frame = g.frame(galleryAt.current);
      const vr = view.getBoundingClientRect();
      const fr = frame?.getBoundingClientRect();
      const to: Box = fr
        ? fitInto(vr.width, vr.height, { left: fr.left - vr.left, top: fr.top - vr.top, width: fr.width, height: fr.height })
        : scaledAbout(vr.width / 2, vr.height / 2, 0.2);
      liftBook(true);
      // the frame's own picture waits under the page (its paper and owl-colour ring stay)
      if (frame) frame.dataset.away = '';
      root.style.pointerEvents = 'none';
      root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduce ? 0 : WALL_IN_MS, easing: 'ease-out', fill: 'both' });
      await mover.to(to, reduce ? 0 : FLY_IN_MS);
      if (!galleryOn.current) return;
      // landed: only now does the wall become the open gallery (focus, touch, its pictures), a
      // re-render and restyle that would have held up the flight's first frame
      await Promise.race([pic, new Promise((r) => setTimeout(r, 400))]);
      setGallery((x) => x && { ...x, shown: true, live: true });
      // the page hands over to its picture: the picture fades in as the page goes
      await g.drawn(galleryAt.current, 300);
      if (frame) {
        for (const c of frame.children) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduce ? 0 : HAND_MS });
        delete frame.dataset.away;
      }
      await mover.fade(1, 0, reduce ? 0 : HAND_MS);
      if (!galleryOn.current) return;
      // the page goes back in place behind the wall
      unpinchRef.current();
      flying.current = false;
      root.style.pointerEvents = '';
    };
    const flyInRef = useRef(flyIn);
    flyInRef.current = flyIn;

    /** A page picked on the wall (or ×): Spread lays it out under the wall, then it flies out of its frame. */
    const leaveGallery = useCallback(async (page: number) => {
      const g = galleryRef.current;
      const root = g?.root;
      const view = viewRef.current;
      if (flying.current || !galleryOn.current) return;
      if (!g || !root || !view) {
        galleryOn.current = false;
        dropGallery();
        return;
      }
      flying.current = true;
      root.style.pointerEvents = 'none';
      const frame = g.frame(page);
      // lifted off the wall while its page is laid out (on screen before the layout holds the thread)
      if (frame?.parentElement) frame.parentElement.dataset.picked = '';
      // held from here, so the pages beside it aren't laid out until it has landed (`tend`)
      pinched.current = true;
      // 2.7.2: its layout comes before any picture still to draw (the wall is leaving)
      for (const d of drawing.current.values()) d.cancel();
      drawing.current.clear();
      if (page !== galleryAt.current) {
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        await pickRef.current(page).catch(() => undefined);
      }
      const reduce = prefersReducedMotion();
      const vr = view.getBoundingClientRect();
      const fr = frame?.getBoundingClientRect();
      const seen = !!fr && fr.bottom > 0 && fr.top < vr.height;
      const from: Box = seen
        ? fitInto(vr.width, vr.height, { left: fr.left - vr.left, top: fr.top - vr.top, width: fr.width, height: fr.height })
        : scaledAbout(vr.width / 2, vr.height / 2, 0.6);
      const mover = liftBook(true);
      if (!mover) {
        galleryOn.current = flying.current = false;
        dropGallery();
        return unpinchRef.current();
      }
      mover.set(from);
      if (seen && frame) frame.dataset.away = '';
      void mover.fade(0, 1, reduce ? 0 : seen ? 110 : 200);
      root.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: reduce ? 0 : FLY_OUT_MS * 0.75,
        delay: reduce ? 0 : FLY_OUT_MS * 0.1,
        easing: 'ease-in',
        fill: 'both',
      });
      await mover.to(HOME, reduce ? 0 : FLY_OUT_MS);
      galleryOn.current = flying.current = false;
      dropGallery();
      unpinchRef.current();
    }, []);

    // ---- turning
    const turnTimer = useRef(0);
    /** 2.4.1: the last touch landed on a page that was moving: no selection or Look up from it
     * (set again by every touch, so it holds until the next one) */
    const caught = useRef(false);
    /** the running turn changes the page (reported when it lands) */
    const turning = useRef(false);
    /** 2.4: a turn stopped by a touch before it landed; the next landing reports it */
    const stopped = useRef(false);
    /** 2.4: holds a running turn where it is on screen (a touch, or a new turn, takes over from there). */
    const interrupt = useCallback(() => {
      if (!animating.current) return;
      setTrack(liveX(), false);
      window.clearTimeout(turnTimer.current);
      turnTimer.current = 0;
      animating.current = false;
      stopped.current ||= turning.current;
    }, []);
    const go = useCallback(
      (to: number, v = 0) => {
        interrupt();
        const target = secAt(to);
        if (!target?.wrap) {
          // not laid out yet (or the book's edge): a small bounce shows it's there or the end
          to = screen.current;
        }
        const turned = to !== screen.current || stopped.current;
        stopped.current = false;
        turning.current = turned;
        if (turned) anchorRef.current = null;
        screen.current = to;
        animating.current = true;
        const ms = landTrack(to * geo.current.vw, v);
        const done = () => {
          turnTimer.current = 0;
          animating.current = false;
          turning.current = false;
          report(turned);
          void tend();
        };
        // 2.4.1: lay out what's next now, not when the turn lands. A burst of taps restarts the turn
        // before it lands, so the pages past the next section were never built and taps did nothing
        // until the thumb paused (pranjal: "have to stop for a second")
        void tend();
        if (prefersReducedMotion()) done();
        else turnTimer.current = window.setTimeout(done, ms + 20);
      },
      // landTrack only reads refs
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [report, tend, interrupt],
    );
    const next = useCallback(() => go(screen.current + 1), [go]);
    const prev = useCallback(() => go(screen.current - 1), [go]);

    // pointers: swipe and tap zones; two fingers closing open the gallery (2.7)
    useEffect(() => {
      const el = viewRef.current!;
      const pts = new Map<number, { x: number; y: number }>();
      let start: { x: number; y: number; t: number } | null = null;
      let mode: 'none' | 'drag' | 'pinch' | 'scroll' | 'hold' | 'shuttle' = 'none';
      let dx = 0;
      /** 2.4: where the track was when this touch began (mid-turn, not a page's edge) */
      let base = 0;
      /** 2.4.1: pending catch of a page that was moving when this touch began */
      let catchTimer = 0;
      const dropCatch = () => {
        window.clearTimeout(catchTimer);
        catchTimer = 0;
      };
      let raf = 0;
      let hist: Array<{ x: number; t: number }> = [];

      // ---- 2.2.1 book riffle (replaces 2.2's shuttle, pranjal: "replicate riffling through
      // pages"). Hold the folio and Spread becomes a book: the page draws back onto a table with
      // its edges stacked on the right, thick for the pages still to come. The pages are tied to
      // the finger: moving it left from where the hold began riffles forward, right (2.2.4: never up or down)
      // goes back, and bringing it home brings back the page the hold began on. Letting go stays
      // on the page under the finger; the back chip returns to where the hold began.
      const view = viewRef.current;
      const grip = gripRef.current;
      const card = cardRef.current;
      let holdTimer = 0;
      // 2.2.5: a tick is due on the grip's switch (the hold caught, or a page went by); see gripMove
      let tickWanted = 0; // when it became due (0 = none)
      let holdWanted = false; // 2.2.8: the hold's tick waits for the first move, however late
      let lastFlip = 0;
      let finger = { x: 0, y: 0 };
      let sh: {
        ox: number;
        oy: number;
        k0: number;
        shown: number;
        from: { page: number; y: number } | null;
        fromLabel: number;
      } | null = null;
      /** The screens laid out without a gap around the one on show, and whether they reach the book's ends. */
      const builtRange = () => {
        const ch = chain.current;
        const i = ch.indexOf(secAt(screen.current)!);
        if (i < 0) return { lo: screen.current, hi: screen.current, first: true, last: true };
        let a = i;
        let b = i;
        while (a > 0 && ch[a - 1].wrap) a--;
        while (b < ch.length - 1 && ch[b + 1].wrap) b++;
        return {
          lo: ch[a].first,
          hi: ch[b].first + ch[b].screens - 1,
          first: a === 0 && cmpPos(ch[0].start, { page: 1, b: 0, c: 0 }) <= 0,
          last: ch[b].last,
        };
      };
      const folioAt = (k: number) => {
        const s = secAt(k);
        return s?.folios[k - s.first] ?? 1;
      };
      const showCard = (k: number) => {
        const folio = folioAt(k);
        const frac = numPages ? folio / numPages : 0;
        // the stacked edges: pages read on the left, pages to come on the right, as thick as they are
        view?.style.setProperty('--sp-read', frac.toFixed(3));
        if (!card) return;
        const chapter = chapterTitleAt(levelRef.current, folio) ?? '';
        const [n, c, bar] = card.children as unknown as [HTMLElement, HTMLElement, HTMLElement];
        n.textContent = String(folio);
        c.textContent = chapter;
        c.style.display = chapter ? '' : 'none';
        (bar.firstElementChild as HTMLElement).style.transform = `scaleX(${frac})`;
      };
      /** Reads the next runs' pages ahead in the render workers, so laying them out waits less. */
      const warm = (dir: number) => {
        const ch = chain.current;
        if (!ch.length) return;
        const from = dir > 0 ? ch[ch.length - 1].end.page : ch[0].start.page - CHUNK * 2;
        for (let n = Math.max(1, from); n < from + CHUNK * 2 && n <= numPages; n++) void getFlow(n);
      };
      /** Pages from the finger's travel: one per RIFFLE_PX near home, then faster, so a long
       * reach goes far. The same travel always gives the same page (tied, not a speed). */
      const pagesFor = (d: number) => {
        const a = Math.abs(d);
        return Math.sign(d) * (a / RIFFLE_PX + Math.pow(Math.max(0, a - RIFFLE_EASY) / RIFFLE_FAR, 2));
      };
      const riffleMove = () => {
        if (!sh) return;
        // 2.2.4 (pranjal): left and right only; left is forward. Up and down do nothing.
        const d = sh.ox - finger.x;
        const r = builtRange();
        const want = sh.k0 + Math.round(pagesFor(d));
        const k = Math.max(r.lo, Math.min(r.hi, want));
        if ((want > r.hi && r.last) || (want < r.lo && r.first)) {
          if (k !== sh.shown || !view?.dataset.edge) haptic('edge');
          if (view) view.dataset.edge = '';
        } else if (view) delete view.dataset.edge;
        if (k === sh.shown) return;
        const dir = k - sh.shown;
        const crossed = secAt(k) !== secAt(sh.shown);
        sh.shown = k;
        screen.current = k;
        // each page flicks over in a blink; a quick riffle retargets the slide mid-flight
        setTrack(k * geo.current.vw, true, RIFFLE_MS);
        haptic('tick');
        tickWanted ||= performance.now();
        showCard(k);
        if (crossed || k === r.hi || k === r.lo) {
          warm(dir);
          void tend().then(() => sh && riffleMove());
        }
      };
      const beginShuttle = () => {
        holdTimer = 0;
        if (mode !== 'hold' || !start || !secAt(screen.current)?.wrap) {
          if (mode === 'hold') mode = 'none';
          return;
        }
        mode = 'shuttle';
        clearTextSelection();
        haptic('hold');
        holdWanted = true;
        const pos = posRef.current;
        const from = pos && { page: pos.page, y: yFromPos(flowsDone.current.get(pos.page), pos) };
        anchorRef.current = null;
        setTrack(screen.current * geo.current.vw, false);
        sh = { ox: finger.x, oy: finger.y, k0: screen.current, shown: screen.current, from, fromLabel: folioAt(screen.current) };
        showCard(screen.current);
        if (card) card.dataset.on = '';
        if (view) view.dataset.book = '';
        grip?.setAttribute('data-held', '');
        warm(1);
      };
      const endShuttle = () => {
        const s0 = sh;
        sh = null;
        grip?.removeAttribute('data-held');
        if (card) delete card.dataset.on;
        if (view) {
          delete view.dataset.book;
          delete view.dataset.edge;
        }
        if (!s0) return;
        haptic('snap');
        const to = s0.shown;
        animating.current = true;
        window.setTimeout(
          () => {
            animating.current = false;
            report(to !== s0.k0);
            if (to !== s0.k0 && s0.from) propsRef.current.onRiffled?.(s0.fromLabel, s0.from, folioAt(to));
            void tend();
          },
          // 2.2.7: once the book is full size again; the page's place is read from its lines' rects
          prefersReducedMotion() ? 0 : Math.max(RIFFLE_MS, BOOK_MS) + 20,
        );
      };
      const cancelHold = () => {
        window.clearTimeout(holdTimer);
        holdTimer = 0;
      };
      // ---- 2.7 gallery (pranjal: "pinch out to view book pages like a museum gallery"). Two
      // fingers closing draw the page back onto the riffle's table, under the fingers. Let go drawn
      // back far enough, or closing fast, and the page flies into its frame on the wall (`flyIn`);
      // otherwise it springs back. Nothing is measured while it's scaled (rule 39): a report due
      // meanwhile waits for the page to be full size again (`pinched`).
      // 2.7.1: the page is its own layer from the moment two fingers land, and every step is a
      // Web Animation (one short linear glide a frame, Learnings 18): the GPU scales the page it
      // already has, nothing is re-drawn, and the wall is hung out of sight meanwhile (`hangGallery`).
      const bookEl = view?.querySelector<HTMLElement>('.sp-book') ?? null;
      let pinch: {
        d0: number;
        ox: number;
        oy: number;
        k: number;
        hist: Array<{ t: number; k: number }>;
        on: boolean;
        /** 2.7.3: letting go now opens the gallery (the phone ticks as this changes) */
        open: boolean;
      } | null = null;
      let pinchRaf = 0;
      /** 2.7.4: set with the pinch's switch below */
      let quietPinchHx = () => {};
      const span = () => {
        const [a, b] = [...pts.values()];
        return Math.hypot(a.x - b.x, a.y - b.y);
      };
      /** scale per ms over the last 100 ms; - is closing */
      const pinchSpeed = (p: NonNullable<typeof pinch>, now: number) => {
        const h0 = p.hist[0];
        const dt = now - h0.t;
        return dt >= 30 ? (p.k - h0.k) / dt : 0;
      };
      const beginPinch = () => {
        if (propsRef.current.clipping || galleryOn.current || pinched.current || !bookEl || !view) return;
        if (!secAt(screen.current)?.wrap) return;
        void import('./Gallery'); // ready by the time the fingers have closed a little
        if (!epubRef.current) void keptForRef.current(themeRef.current).ready; // 2.7.2: the kept pictures, too
        const [a, b] = [...pts.values()];
        const r = view.getBoundingClientRect();
        // a layer now, while nothing moves yet, so the first step has nothing to paint. 2.7.4: the
        // table, the page's shadow and the wall (re-aimed, or hung if no rest has hung it yet) too:
        // at full size the page hides them all, so their paint lands before anything moves rather
        // than on the first moving frame
        bookEl.style.willChange = 'transform';
        liftBook(false);
        hangRef.current();
        let free!: () => void;
        const held = new Promise<void>((r) => (free = r));
        pinchHold.current = { p: held, free };
        pinch = {
          d0: Math.max(40, span()),
          ox: (a.x + b.x) / 2 - r.left,
          oy: (a.y + b.y) / 2 - r.top,
          k: 1,
          hist: [{ t: performance.now(), k: 1 }],
          on: false,
          open: false,
        };
      };
      const paintPinch = (t: number) => {
        pinchRaf = 0;
        if (!pinch) return;
        if (!pinch.on) {
          pinch.on = true;
          clearTextSelection();
        }
        bookMover.current?.step(scaledAbout(pinch.ox, pinch.oy, pinch.k), t);
      };
      const pinchMove = () => {
        if (!pinch) return;
        const raw = span() / pinch.d0;
        // closing draws the page back; opening barely gives (there's nothing bigger than the page)
        const k = raw < 1 ? Math.max(PINCH_MIN, raw) : 1 + Math.min(0.03, (raw - 1) * 0.08);
        // each finger moves on its own event, often in the same millisecond: speed is read over the
        // last 100 ms, not between two events
        const now = performance.now();
        pinch.k = k;
        pinch.hist.push({ t: now, k });
        while (pinch.hist.length > 2 && now - pinch.hist[0].t > 100) pinch.hist.shift();
        // 2.7.3: drawn back past PINCH_OPEN, or closing fast past PINCH_FLICK, and letting go opens
        // the gallery; it stays so until the fingers open back past PINCH_FLICK (one tick each way,
        // never a buzz at the line, and a flick that slows as the fingers lift still opens)
        const was = pinch.open;
        pinch.open = k < PINCH_OPEN || (k < PINCH_FLICK && (was || pinchSpeed(pinch, now) < PINCH_FLICK_V));
        if (pinch.open !== was) haptic(pinch.open ? 'snap' : 'tick'); // iOS: the pinch's switch (below)
        if (!pinch.on && k > 0.985) return;
        if (!pinchRaf) pinchRaf = requestAnimationFrame(paintPinch);
      };
      const endPinch = () => {
        const p = pinch;
        pinch = null;
        cancelAnimationFrame(pinchRaf);
        pinchRaf = 0;
        pinchHold.current?.free();
        pinchHold.current = null;
        const opens =
          !!p && (p.open || p.k < PINCH_OPEN || (p.k < PINCH_FLICK && pinchSpeed(p, performance.now()) < PINCH_FLICK_V));
        // 2.7.4: a pinch that won't open keeps its switch from ticking as the finger lifts
        if (!opens) quietPinchHx();
        if (!p?.on || !bookEl) {
          // two fingers that never closed: the table and the wall go as they came (the wall stays hung)
          if (p && !galleryOn.current) {
            dropGallery(true);
            unpinchRef.current();
          }
          return;
        }
        // the last step drawn is where the page is: one queued behind the lift is dropped above
        bookMover.current?.step(scaledAbout(p.ox, p.oy, p.k), performance.now());
        if (opens) {
          void flyInRef.current();
          return;
        }
        const back = bookMover.current?.to(HOME, prefersReducedMotion() ? 0 : 280);
        void back?.then(() => {
          if (galleryOn.current || pinch) return;
          dropGallery(true);
          unpinchRef.current();
        });
      };

      const write = () => {
        raf = 0;
        const t = trackRef.current;
        if (!t || mode !== 'drag' || !start) return;
        // past the first or last page the page resists, like iOS's rubber band
        const edge = (dx > 0 && !secAt(screen.current - 1)?.wrap) || (dx < 0 && !secAt(screen.current + 1)?.wrap);
        const d = edge ? Math.sign(dx) * Math.pow(Math.abs(dx), 0.7) : dx;
        setTrack(base - d, false);
      };
      const down = (e: PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        restlessRef.current();
        if (galleryOn.current) return; // 2.7.1: the page is flying, or the gallery is over it
        // 2.1.2.4: a primary pointer means no other finger is down. A finger whose up never
        // reached us (iOS's text selection takes the touch over, or the word under it is
        // re-wrapped mid-press) stayed in `pts`, so every later touch counted as a second finger:
        // a "pinch" that never ended, and no swipe or tap worked again.
        if (e.isPrimary) pts.clear();
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        cancelHold();
        if (sh) endShuttle();
        if (pts.size >= 2) {
          // 2.1.1.1 (pranjal): no pinch for text size in Spread (the stepper's job); two fingers put
          // a half-done swipe back. 2.7: closing them draws the page back toward the gallery.
          if (mode === 'drag') go(screen.current);
          mode = 'pinch';
          start = null;
          if (pts.size === 2 && !pinch) beginPinch();
          return;
        }
        // 2.4: a touch mid-turn holds the page where it is and goes on from there; every way this
        // touch ends lands it again (`up`). 2.4.1: only once it has stayed CATCH_MS or starts to
        // drag; a quick tap leaves the page moving. Nothing on a moving page can be selected or
        // looked up (caught.current): it's a page being turned, not one being read.
        dropCatch();
        caught.current = animating.current;
        if (animating.current) {
          catchTimer = window.setTimeout(() => {
            catchTimer = 0;
            if (start && (mode === 'none' || mode === 'hold')) {
              interrupt();
              base = trackX.current;
            }
          }, CATCH_MS);
        }
        base = trackX.current;
        start = { x: e.clientX, y: e.clientY, t: performance.now() };
        hist = [{ x: e.clientX, t: start.t }];
        mode = 'none';
        dx = 0;
        finger = { x: e.clientX, y: e.clientY };
        // 2.2: a press on the folio may become the page shuttle; a tap there still turns the page
        if (grip && e.target instanceof Node && grip.contains(e.target) && !hasSelection()) {
          mode = 'hold';
          holdTimer = window.setTimeout(beginShuttle, HOLD_MS);
        } else if (e.pointerType === 'touch') armPinchHx(e.clientX, e.clientY);
      };
      const move = (e: PointerEvent) => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (mode === 'pinch') {
          if (pts.size === 2) pinchMove();
          return;
        }
        if (!start || pts.size !== 1) return;
        finger = { x: e.clientX, y: e.clientY };
        if (mode === 'shuttle') {
          // 2.2.8: the tick this page asks for lands on the touchmove (the only move WebKit's
          // switch reads, `CheckboxSwitch::handleTouchEvent`); steering here as well did nothing
          riffleMove();
          return;
        }
        const mx = e.clientX - start.x;
        const my = e.clientY - start.y;
        if (mode === 'hold') {
          // moved off before the hold caught: an ordinary swipe
          if (Math.hypot(mx, my) <= 10) return;
          cancelHold();
          mode = 'none';
        }
        if (mode === 'none') {
          if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my) * 1.2 && !hasSelection()) mode = 'drag';
          else if (Math.abs(my) > 12) mode = 'scroll';
        }
        if (mode === 'drag') {
          if (catchTimer || animating.current) {
            // a drag that begins on a moving page catches it where it is now
            dropCatch();
            interrupt();
            base = trackX.current + mx;
          }
          dx = mx;
          hist.push({ x: e.clientX, t: performance.now() });
          if (hist.length > 6) hist.shift();
          if (!raf) raf = requestAnimationFrame(write);
        }
      };
      const up = (e: PointerEvent) => {
        if (!pts.has(e.pointerId)) return;
        pts.delete(e.pointerId);
        if (!pts.size) disarmPinchHx();
        // 2.1.0.2: a drag frame still queued would run after the turn starts and pin the track
        // where the finger was, mid-turn (the "frozen halfway" page), so drop it
        if (raf && !pts.size) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        cancelHold();
        dropCatch();
        if (mode === 'shuttle') {
          endShuttle();
          mode = 'none';
          start = null;
          return;
        }
        if (mode === 'hold') mode = 'none'; // a tap on the folio: the turn zone has it
        if (mode === 'pinch') {
          if (pts.size < 2 && pinch) endPinch(); // decided as the first finger lifts
          if (pts.size) return; // wait for the last finger
          mode = 'none';
          start = null;
          settle();
          return;
        }
        if (!start || e.type === 'pointercancel') {
          if (mode === 'drag' || !pts.size) settle();
          start = null;
          return;
        }
        const s = start;
        start = null;
        const vw = geo.current.vw;
        if (mode === 'drag') {
          const h0 = hist[0];
          const h1 = hist[hist.length - 1];
          const v = (h1.x - h0.x) / Math.max(1, h1.t - h0.t); // px per ms, the finger's
          // how far the page is from resting, toward the next page (+) or the one before (-)
          const off = base - dx - screen.current * vw;
          const far = Math.abs(off) > vw * 0.22;
          const fast = Math.abs(v) > 0.3 && Math.sign(v) === -Math.sign(off);
          const dir = off > 0 ? 1 : -1;
          // 2.4: the page lands at the finger's speed (the track moves against the finger)
          if (far || fast) go(screen.current + dir, Math.abs(v));
          else go(screen.current, Math.abs(v));
          return;
        }
        if (mode !== 'none') return settle();
        const moved = Math.hypot(e.clientX - s.x, e.clientY - s.y);
        if (moved > 10 || performance.now() - s.t > 450) return settle();
        if (hasSelection()) {
          // this tap puts the selection away. 2.1.2.4: Owl does it, not iOS: under touch-action
          // none iOS can leave it up, and while it stays every swipe and tap is ignored
          clearTextSelection();
          return settle();
        }
        // 2.4.5.2: in Clip Mode a tap picks a paragraph (ClipModeSpread); swipes still turn
        if (propsRef.current.clipping) return settle();
        const x = e.clientX / Math.max(1, el.clientWidth);
        // 2.1.3.9: 30% -> 20% (taps meant for the bars turned pages); 2.1.3.11: 25%, 20% was too little.
        // 2.4.1: the 2.4 zones that widened after a turn are gone (pranjal), back to a fixed 25%
        if (x < TURN_ZONE) go(screen.current - 1);
        else if (x > 1 - TURN_ZONE) go(screen.current + 1);
        else {
          settle();
          propsRef.current.onTap();
        }
      };
      /** 2.4: a page held mid-turn by a touch that didn't turn it lands where it was going. */
      const settle = () => {
        if (!animating.current && trackX.current !== screen.current * geo.current.vw) go(screen.current);
      };
      el.addEventListener('pointerdown', down, { passive: true });
      el.addEventListener('pointermove', move, { passive: true });
      // on window: an up over the Look up pill, or on a node that left the page, still counts
      window.addEventListener('pointerup', up, { passive: true });
      window.addEventListener('pointercancel', up, { passive: true });
      // iOS's own page zoom: touch-action: none should stop it; WebKit's gesture events make sure
      const noZoom = (e: Event) => e.preventDefault();
      el.addEventListener('gesturestart', noZoom);
      // 2.2: no text selection or Look up from a press on the folio. iOS picks the nearest words
      // under a long press even on unselectable chrome (Learnings §7). 2.2.2: the touch can't be
      // cancelled any more (the grip's switch must get it, for its haptic), so a selection that
      // starts while a finger is on the grip is refused instead.
      let onGrip = false;
      let gripAt = { x: 0, y: 0 };
      // 2.2.3: the grip's switch (HapticSwitch) follows a finger that slides on it, like a real
      // iOS switch's thumb, and ticks each time the finger crosses to its other side: the "random"
      // ticks pranjal felt mid-swipe. A swipe's moves are kept from the switch (no ticks).
      // 2.2.5: that same slide is the only way a web page can tick mid-touch, so the riffle steers
      // it. While riffling the switch is moved under the finger on every move: kept with the finger
      // on the side it's already on (no tick), and moved so the finger is on its other side when a
      // tick is due (the hold caught, or a page went by). WebKit then flips it and plays the tick
      // on that move. A resting finger still sends tiny moves, so the hold's tick lands at once.
      const hx = grip?.querySelector<HTMLInputElement>('.hx') ?? null;
      let on = false; // the switch's visual state, as WebKit sees it
      const HX_W = 80;
      const HX_H = 40;
      const gripDown = (e: TouchEvent) => {
        onGrip = true;
        gripAt = { x: e.touches[0]?.clientX ?? 0, y: e.touches[0]?.clientY ?? 0 };
        on = !!hx?.checked;
        tickWanted = 0;
        holdWanted = false;
      };
      // 2.2.6 (pranjal: ticks only when riffling slowly): one flip at most every TICK_GAP_MS, so a
      // fast riffle is a steady purr rather than a pile of flips the Taptic Engine drops; a tick
      // older than TICK_STALE_MS is let go, so none lands after the pages have stopped.
      const TICK_GAP_MS = 45;
      const TICK_STALE_MS = 140;
      // 2.2.8 (pranjal: haptics hit or miss): the hold and page ticks came through or not depending
      // on where the thumb landed on the folio and on the switch's state. WebKit's first flip of a
      // drag isn't at the switch's middle: it's 40% of its width past where the drag began
      // (`updateIsSwitchVisuallyOnFromAbsoluteLocation`), and that start is the touch point inside
      // the 96 px grip. With the finger held at 8% / 92% of an 80 px box, a thumb on the right half
      // of the folio (switch off), or the left half (switch on), never crossed it, so nothing
      // ticked for the whole riffle. The box is now put far to one side of the finger (FAR px), past
      // any start WebKit can have, so every steered flip crosses.
      const FAR = 400;
      const steer = (x: number, y: number) => {
        if (!hx || !grip) return;
        const now = performance.now();
        if (tickWanted && now - tickWanted > TICK_STALE_MS) tickWanted = 0;
        if ((holdWanted || tickWanted) && now - lastFlip >= TICK_GAP_MS) {
          holdWanted = false;
          tickWanted = 0;
          lastFlip = now;
          on = !on;
        }
        const g = grip.getBoundingClientRect();
        // off: the finger is far left of the box (thumb side); on: far right of it
        const left = x - g.left + (on ? -FAR - HX_W : FAR);
        const top = y - g.top - HX_H / 2;
        Object.assign(hx.style, { inset: 'auto', left: `${left}px`, top: `${top}px`, width: `${HX_W}px`, height: `${HX_H}px` });
        void hx.offsetLeft; // laid out before WebKit reads the switch's box for this move
      };
      const gripMove = (e: TouchEvent) => {
        const t = e.touches[0];
        if (!t) return;
        if (mode === 'shuttle') return steer(t.clientX, t.clientY); // the switch gets this move, steered
        const far = Math.hypot(t.clientX - gripAt.x, t.clientY - gripAt.y) > 6;
        if ((far || mode === 'hold') && e.cancelable) e.preventDefault();
      };
      const gripUp = () => {
        // 2.2.8: back over the whole grip at once (it's far off the finger now), so a quick
        // next press still lands on it
        if (hx) hx.removeAttribute('style');
        window.setTimeout(() => {
          onGrip = false;
        }, 50);
      };
      // 2.7.3 (pranjal: a haptic as the pinch opens the gallery). The grip's way (above): only a real
      // switch under a finger can tick mid-touch. A pinch's first finger lands on the page (it may
      // be a tap, a swipe or a press to select), so while one finger is down a switch lies over the
      // page (`.sp-pinch-hx[data-armed]`) and a second finger lands on it. Steered like the grip's
      // (`steer`): kept on its side of that finger, and moved past it when `pinch.open` changes, so
      // WebKit flips it on that move and the phone ticks. Off again once the fingers lift.
      const pinchBox = pinchHxRef.current;
      const phx = pinchBox?.querySelector<HTMLInputElement>('.hx') ?? null;
      let phxOn = false;
      // 2.7.4 (pranjal: the pinch's haptic doesn't fire). Three things WebKit does
      // (`CheckboxSwitch.cpp`): it follows a finger on a switch only from 200 ms after it lands
      // (`switchHeldDelay`), starting from the switch's `checked`; and when the finger lifts with
      // the switch not back where it began, or before those 200 ms, it clicks it (checked flips,
      // and a tick plays). 2.7.3 steered by `pinch.open` alone, as if the switch were always off:
      // after one pinch that opened the gallery it was on, so later pinches ticked at random or
      // not at all. Now the side is taken from `checked` (`phxBase`), and a pinch that won't open
      // disables the switch before its finger lifts, so only an opening pinch ticks: as it crosses
      // the line once 200 ms have passed, or as the fingers let go if they were quicker.
      let phxBase = false;
      // 2.7.5.4 (pranjal: "Lookup has been frozen in Spread"). Armed, the switch lay over the whole
      // page, under the first finger too, and iOS's long press asks what is under that finger: a
      // switch, not words, so nothing was selected and there was no Look up. The armed switch now
      // has a hole where the first finger is (`HOLE` px each way), so a press there finds the words;
      // a pinch's second finger lands further off than that and still gets the switch.
      const HOLE = 64;
      const armPinchHx = (x: number, y: number) => {
        if (!pinchBox || !phx || propsRef.current.clipping || !secAt(screen.current)?.wrap) return;
        const g = pinchBox.getBoundingClientRect();
        const [l, t, r, b] = [x - g.left - HOLE, y - g.top - HOLE, x - g.left + HOLE, y - g.top + HOLE];
        // the page, then the hole inside it (evenodd leaves the hole out)
        pinchBox.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${l}px ${t}px, ${r}px ${t}px, ${r}px ${b}px, ${l}px ${b}px, ${l}px ${t}px)`;
        if (hasSelection()) return; // 2.7.5.5: a finger on a selection's handle drags it over the words
        phx.disabled = false;
        phxBase = phxOn = phx.checked;
        pinchBox.dataset.armed = '';
        // 2.7.5.5: a finger held still is a press to select, not a pinch's first finger
        window.clearTimeout(stillTimer);
        stillTimer = window.setTimeout(() => {
          if (pts.size === 1 && !pinch && start && Math.hypot(finger.x - start.x, finger.y - start.y) < 10) disarmPinchHx();
        }, STILL_MS);
      };
      // 2.7.5.5 (pranjal: dragging a selection over "San Francisco" stopped at "San Francis"). The hole
      // only cleared the press's spot: the finger then slid on, still down, past the hole's edge onto
      // the switch, and the selection could grow no further. Once words are selected, or the finger
      // has rested STILL_MS, the switch goes away until every finger is up.
      const STILL_MS = 300;
      let stillTimer = 0;
      const selected = () => hasSelection() && disarmPinchHx();
      quietPinchHx = () => {
        if (phx && pinchBox && 'armed' in pinchBox.dataset) phx.disabled = true;
      };
      const disarmPinchHx = () => {
        window.clearTimeout(stillTimer);
        if (!pinchBox || !('armed' in pinchBox.dataset)) return;
        delete pinchBox.dataset.armed;
        pinchBox.style.clipPath = '';
        phx?.removeAttribute('style');
      };
      const pinchHxMove = (e: TouchEvent) => {
        const t = e.targetTouches[0];
        if (!t || !pinchBox || !phx) return;
        if (pinch) phxOn = phxBase !== pinch.open;
        const g = pinchBox.getBoundingClientRect();
        const left = t.clientX - g.left + (phxOn ? -FAR - HX_W : FAR);
        const top = t.clientY - g.top - HX_H / 2;
        Object.assign(phx.style, { inset: 'auto', left: `${left}px`, top: `${top}px`, width: `${HX_W}px`, height: `${HX_H}px` });
        void phx.offsetLeft; // laid out before WebKit reads the switch's box for this move
      };
      // a touch iOS took over (text selection) never sends its pointerup
      const touchesGone = (e: TouchEvent) => !e.touches.length && disarmPinchHx();
      const noSelect = (e: Event) => {
        if (onGrip || caught.current || mode === 'hold' || mode === 'shuttle') e.preventDefault();
      };
      // 2.4.1: nor a callout from a press that caught a moving page
      const noCaughtMenu = (e: Event) => caught.current && e.preventDefault();
      el.addEventListener('contextmenu', noCaughtMenu);
      const noMenu = (e: Event) => e.preventDefault();
      grip?.addEventListener('touchstart', gripDown, { passive: true });
      phx?.addEventListener('touchmove', pinchHxMove, { passive: true });
      window.addEventListener('touchend', touchesGone, { passive: true });
      window.addEventListener('touchcancel', touchesGone, { passive: true });
      // not passive, to keep the switch from sliding; the view has touch-action none, so no scroll waits on it
      grip?.addEventListener('touchmove', gripMove, { passive: false });
      window.addEventListener('touchend', gripUp, { passive: true });
      window.addEventListener('touchcancel', gripUp, { passive: true });
      document.addEventListener('selectstart', noSelect);
      grip?.addEventListener('contextmenu', noMenu);
      document.addEventListener('selectionchange', selected);
      return () => {
        cancelHold();
        sh = null;
        cancelAnimationFrame(pinchRaf);
        pinchHold.current?.free();
        pinchHold.current = null;
        if (pinched.current && !galleryOn.current) unpinchRef.current();
        grip?.removeEventListener('touchstart', gripDown);
        phx?.removeEventListener('touchmove', pinchHxMove);
        window.removeEventListener('touchend', touchesGone);
        window.removeEventListener('touchcancel', touchesGone);
        disarmPinchHx();
        grip?.removeEventListener('touchmove', gripMove);
        window.removeEventListener('touchend', gripUp);
        window.removeEventListener('touchcancel', gripUp);
        document.removeEventListener('selectstart', noSelect);
        document.removeEventListener('selectionchange', selected);
        grip?.removeEventListener('contextmenu', noMenu);
        el.removeEventListener('contextmenu', noCaughtMenu);
        dropCatch();
        el.removeEventListener('gesturestart', noZoom);
        el.removeEventListener('pointerdown', down);
        el.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        cancelAnimationFrame(raf);
      };
    }, [go, tend, report, getFlow, numPages, interrupt]);

    // 2.1.2.8: a long press selects the whole word. iOS ends a word at the soft hyphens Spread puts
    // in for justified lines (2.1.2.1), so a press selected one syllable; 2.1.2.7 widened the
    // selection afterwards, but iOS put its own back on release ("mo" of moment). Now the word
    // under the finger loses its soft hyphens the moment it's touched, before iOS picks a word.
    useEffect(() => {
      const el = viewRef.current;
      if (!el) return;
      const down = (e: PointerEvent) => {
        // 2.4.1: not on a moving page, where nothing is selected (`caught`, set by the earlier listener)
        if (e.isPrimary && !caught.current && !gripRef.current?.contains(e.target as Node))
          unhyphenateAt(el, e.clientX, e.clientY);
      };
      el.addEventListener('pointerdown', down, { passive: true });
      return () => el.removeEventListener('pointerdown', down);
    }, []);

    // keyboard
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        if (galleryOn.current) return; // 2.7: the gallery has the keys (Escape)
        if ((e.target as HTMLElement)?.closest?.('input:not(.hx), textarea')) return;
        if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') next();
        else if (e.key === 'ArrowLeft' || e.key === 'PageUp') prev();
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [next, prev]);

    // ---- theme: text recolours through CSS; figures are redrawn (the visible ones ahead of it)
    const prepared = useRef(new Map<HTMLElement, HTMLCanvasElement>());
    const prepareTheme = useCallback(
      async (th: ReaderTheme) => {
        prepared.current.clear();
        const s = secAt(screen.current);
        if (!s) return;
        const into = new Map<HTMLElement, HTMLCanvasElement>();
        await Promise.race([drawSec(s, th, into), new Promise((r) => setTimeout(r, 700))]);
        prepared.current = into;
      },
      [drawSec],
    );
    useEffect(() => {
      for (const [fig, canvas] of prepared.current) {
        if (!fig.isConnected) continue;
        fig.replaceChildren(canvas);
        fig.dataset.theme = theme;
      }
      prepared.current.clear();
      for (const s of chain.current) if (s.wrap) void drawSec(s, theme);
    }, [theme, drawSec]);
    // 2.7.4: a wall hung at rest holds the old theme's pictures
    useEffect(() => setGallery((x) => (x?.rest ? null : x)), [theme]);

    // ---- page previews for the scrub card and (2.7) the gallery
    const previews = useRef(new Map<number, string>());
    const drawing = useRef(new Map<number, { p: Promise<string | null>; users: number; cancel: () => void }>());
    /** most recently used last, so the cap drops the oldest */
    const remember = (n: number, url: string) => {
      const map = previews.current;
      map.delete(n);
      map.set(n, url);
      for (const [k, u] of map) {
        if (map.size <= PREVIEWS_MAX) break;
        URL.revokeObjectURL(u);
        map.delete(k);
      }
    };
    // 2.7.2: every picture drawn is kept (IndexedDB `thumbs`, as `wallTheme`): a book's gallery opens
    // from storage the next time, and a picture the cap let go comes back without a draw
    const kept = useRef<{ id: string; key: string; blobs: Map<number, Blob>; ready: Promise<void> } | null>(null);
    const unkept = useRef<ThumbRecord[]>([]);
    const keptFor = (th: ReaderTheme) => {
      const id = propsRef.current.book.id;
      const key = wallTheme(th);
      if (kept.current?.key !== key || kept.current.id !== id) {
        const blobs = new Map<number, Blob>();
        const ready = getThumbs(id, key).then((rows) => {
          for (const r of rows) if (!blobs.has(r.page)) blobs.set(r.page, r.blob);
        });
        kept.current = { id, key, blobs, ready };
      }
      return kept.current;
    };
    const keptForRef = useRef(keptFor);
    keptForRef.current = keptFor;
    /** writes the pictures drawn since the last time */
    const keepNow = useRef(() => {
      const batch = unkept.current;
      unkept.current = [];
      void putThumbs(batch);
    });
    const previewUrl = useCallback(
      async (n: number, signal?: AbortSignal, bias = -10) => {
        if (!doc || n < 1 || n > doc.numPages) return null;
        const map = previews.current;
        const hit = map.get(n);
        if (hit) {
          remember(n, hit);
          return hit;
        }
        const th = themeRef.current;
        const store = keptForRef.current(th);
        await store.ready;
        if (signal?.aborted || th !== themeRef.current) return null;
        const again = map.get(n);
        if (again) return again;
        const blob = store.blobs.get(n);
        if (blob) {
          const url = URL.createObjectURL(blob);
          remember(n, url);
          return url;
        }
        // one draw per page, however many ask; it's cancelled once nobody wants it (a gallery page
        // scrolled away), so a fast scroll through the wall never queues the whole book
        let d = drawing.current.get(n);
        if (!d) {
          const handle = pool && !pool.broken ? pool.render({ page: n, scale: 1, ratio: 1, width: 264, theme: th, bias }) : null;
          const p = (async () => {
            let canvas: HTMLCanvasElement | null = null;
            if (handle) {
              const b = await handle.promise;
              // 2.7.4: copying and JPEG-encoding a picture runs on the main thread, which drives a
              // pinch's every step: under the fingers, one picture a frame, just after its step
              await pinchSlot();
              if (b) canvas = bitmapCanvas(b);
            } else {
              const pg = await doc.getPage(n);
              const vp = pg.getViewport({ scale: 1 });
              canvas = await drawCrop(doc, n, 264 / vp.width, 1, null, th).catch(() => null);
            }
            if (!canvas) return null;
            const blob = await new Promise<Blob | null>((r) => canvas!.toBlob(r, 'image/jpeg', 0.8));
            canvas.width = 0;
            if (!blob || th !== themeRef.current) return null;
            const url = URL.createObjectURL(blob);
            remember(n, url);
            if (kept.current === store && !store.blobs.has(n)) {
              store.blobs.set(n, blob);
              const id = store.id;
              unkept.current.push({ key: `${id}|${store.key}|${n}`, bookId: id, theme: store.key, page: n, blob });
              if (unkept.current.length >= KEEP_EVERY) keepNow.current();
            }
            return url;
          })().finally(() => drawing.current.get(n) === entry && drawing.current.delete(n));
          const entry = { p, users: 0, cancel: () => handle?.cancel() };
          d = entry;
          drawing.current.set(n, entry);
        }
        const job = d;
        job.users++;
        const drop = () => {
          if (--job.users > 0) return;
          job.cancel();
          // a page that comes back on screen starts a new draw rather than waiting on this one
          if (drawing.current.get(n) === job) drawing.current.delete(n);
        };
        signal?.addEventListener('abort', drop, { once: true });
        try {
          return await job.p;
        } finally {
          if (!signal?.aborted) {
            signal?.removeEventListener('abort', drop);
            job.users--;
          }
        }
      },
      [doc, pool],
    );
    useEffect(() => {
      // written before iOS may end the app in the background, too
      const keep = keepNow.current;
      const hidden = () => document.hidden && keep();
      document.addEventListener('visibilitychange', hidden);
      return () => document.removeEventListener('visibilitychange', hidden);
    }, []);
    useEffect(() => {
      const map = previews.current;
      const keep = keepNow.current;
      return () => {
        keep();
        for (const u of map.values()) URL.revokeObjectURL(u);
        map.clear();
      };
    }, [theme]);

    const getPageText = useCallback(
      async (n: number, opts?: { idle?: boolean; plain?: boolean }) => {
        // 2.6 Perch's book index and 2.6.1 chapter: the text alone, never a page layout (an EPUB's
        // is in memory; a PDF's from pdf.js, as readWords reads it)
        if ((opts?.idle || opts?.plain) && epub) {
          const f = epub.flows[n - 1];
          if (!f) throw new Error('No such page');
          return f.blocks
            .filter((b): b is TextBlock => b.k !== 'fig')
            .map((b) => b.runs.map((r) => r.t).join(''))
            .join('\n');
        }
        if ((opts?.idle || opts?.plain) && doc) {
          if (n < 1 || n > doc.numPages) throw new Error('No such page');
          const page = await doc.getPage(n);
          const text = pageTextFromItems((await page.getTextContent()).items as Array<{ str?: string; hasEOL?: boolean }>);
          page.cleanup();
          return text;
        }
        const f = await getFlow(n);
        if (!f) throw new Error('No such page');
        return f.blocks
          .filter((b): b is TextBlock => b.k !== 'fig')
          .map((b) => b.runs.map((r) => r.t).join(''))
          .join('\n');
      },
      [getFlow, epub, doc],
    );

    /** 2.7: a page picked on the gallery's wall, and a jump like a riffle's: the back chip returns to
     * where the pinch began. 2.7.1: laid out under the wall before it flies out (resolves then). */
    const pickPage = useCallback(
      (n: number) => {
        const from = posRef.current;
        const fromAt = from && { page: from.page, y: yFromPos(flowsDone.current.get(from.page), from) };
        const fromLabel = folioNow();
        const page = Math.min(Math.max(1, n), numPages);
        return getFlow(page)
          .then((f) => openAt(f ? posFromY(f, 0) : { page, b: 0, c: 0 }))
          .then(() => {
            if (fromAt) propsRef.current.onRiffled?.(fromLabel, fromAt, folioNow());
          });
      },
      // folioNow only reads refs
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [getFlow, openAt, numPages],
    );
    const pickRef = useRef(pickPage);
    pickRef.current = pickPage;
    const galleryThumb = useCallback<NonNullable<GalleryProps['thumb']>>((n, signal) => previewUrl(n, signal), [previewUrl]);
    const galleryBlocks = useCallback<NonNullable<GalleryProps['blocks']>>(
      (n) => epubRef.current?.flows[n - 1]?.blocks ?? null,
      [],
    );

    useImperativeHandle(
      ref,
      () => ({
        goToPage: (n, frac = 0) => {
          if (!ready) return;
          const page = Math.min(Math.max(1, Math.round(n)), numPages);
          void getFlow(page).then((f) => openAt(f ? posFromY(f, frac) : { page, b: 0, c: 0 }));
        },
        zoom: () => {},
        previewUrl,
        getPageText,
        getDocument: () => doc,
        // 2.5: an EPUB's passage for Export and Save to clips (no PDF to read it from)
        passage: epub ? async (range) => (await import('../epub/passage')).epubPassage(epub.flows, range) : undefined,
        flow: epub ? { id: epub.flow, chapterStart: (n) => epub.starts.filter((s) => s <= n).pop() ?? 1 } : undefined,
        getOutline: async () => outline ?? [],
        prepareTheme,
        getPosition: () => {
          const p = posRef.current;
          if (!p) return null;
          return { page: p.page, y: yFromPos(flowsDone.current.get(p.page), p) };
        },
        // 2.4.5.2: Clip Mode in Spread (features/clip/ClipModeSpread.tsx)
        spreadClip: {
          lineY: (page, b, c) => {
            const f = flowsDone.current.get(page);
            const blk = f && !f.scanned ? f.blocks[b] : undefined;
            if (!blk) return null;
            const ln = blk.k !== 'fig' ? blk.ln : undefined;
            if (epub && blk.k !== 'fig') {
              // 2.5: an EPUB's page fractions count characters, so a clip cuts at the very letter
              const len = Math.max(
                1,
                blk.runs.reduce((a, r) => a + r.t.length, 0),
              );
              const at = (k: number) => blk.y0 + ((blk.y1 - blk.y0) * Math.min(len, Math.max(0, k))) / len;
              return { y0: at(c), y1: at(c + 1) };
            }
            if (!ln?.length) return { y0: blk.y0, y1: blk.y1 };
            let i = 0;
            while (i + 3 < ln.length && ln[i + 3] <= c) i += 3;
            return { y0: ln[i + 1], y1: ln[i + 2] };
          },
        },
      }),
      [doc, epub, ready, numPages, getFlow, openAt, previewUrl, getPageText, outline, prepareTheme],
    );

    return (
      <>
        <div
          ref={viewRef}
          className="sp-view"
          data-face={face}
          data-busy={busy || undefined}
          data-clipping={props.clipping || undefined}
        >
          <div ref={probeRef} className="safe-probe sp-probe" aria-hidden />
          <div className="sp-book">
            <div ref={trackRef} className="sp-track" />
          </div>
          {/* 2.2.7: new sections are laid out and measured here, never inside the riffle's shrunk book */}
          <div ref={stageRef} className="sp-stage" aria-hidden />
          <div className="sp-edges" aria-hidden />
          {/* 2.2.2: a real, invisible iOS switch under the finger (Kiron's way): the phone ticks when a finger flips it */}
          <div ref={gripRef} data-part="Folio grip" className="sp-grip" aria-hidden>
            <HapticSwitch />
          </div>
          {/* 2.7.3: over the page while one finger is down, for a pinch's second finger: it ticks as the pinch will open the gallery */}
          <div ref={pinchHxRef} className="sp-pinch-hx" aria-hidden>
            <HapticSwitch />
          </div>
          <div ref={cardRef} className="sp-shuttle" aria-hidden>
            <div className="sp-shuttle-n" />
            <div className="sp-shuttle-c" />
            <div className="sp-shuttle-bar">
              <i />
            </div>
          </div>
        </div>
        {/* 2.7.1: beside the view, not in body: the page (in the view, z 46) can fly over the wall (z 45) */}
        {gallery && (
          <Suspense fallback={null}>
            <Gallery
              ref={galleryRef}
              title={props.book.title}
              numPages={numPages}
              current={gallery.current}
              chapters={outline ?? NO_CHAPTERS}
              aspect={gallery.aspect}
              thumb={isEpub ? undefined : galleryThumb}
              blocks={isEpub ? galleryBlocks : undefined}
              shown={gallery.shown}
              rest={gallery.rest}
              live={gallery.live}
              warm={gallery.warm}
              onCentre={onGalleryCentre}
              onReady={onGalleryReady}
              onPick={leaveGallery}
            />
          </Suspense>
        )}
      </>
    );
  }),
);
export default SpreadReader;

/** 2.3 (pranjal: tapping on from 576 showed 576 again): a PDF page that takes several screens
 * shows them as dots before its folio, iOS's page control in miniature: the folio still says
 * which page of the PDF this is, and the dots say which part of it, and how much is left.
 * Runs of screens with the same folio, across sections; past MAX_DOTS, a short line with a
 * moving segment. A page that fits one screen shows its number alone, as before. */
function leaves(chain: Sec[]) {
  const items: Array<{ el: HTMLElement | undefined; folio: number }> = [];
  for (const s of chain) {
    const els = s.wrap ? [...s.wrap.querySelectorAll<HTMLElement>(':scope > .sp-folio')] : [];
    s.folios.forEach((folio, k) => items.push({ el: els[k], folio }));
  }
  for (let i = 0; i < items.length;) {
    let j = i + 1;
    while (j < items.length && items[j].folio === items[i].folio) j++;
    for (let k = i; k < j; k++) {
      const el = items[k].el;
      const key = `${k - i}/${j - i}`;
      if (!el || el.dataset.leaf === key) continue;
      el.dataset.leaf = key;
      el.replaceChildren(String(items[k].folio));
      if (j - i > 1) el.prepend(leafMark(k - i, j - i));
    }
    i = j;
  }
}

/** 2.3: up to this many screens of one page show as dots; more as a line with a segment. */
const MAX_DOTS = 6;
/** The dots (or line) before a folio: screen `i` of the `n` its PDF page takes. */
function leafMark(i: number, n: number) {
  const m = document.createElement('span');
  if (n <= MAX_DOTS) {
    m.className = 'sp-leaf';
    for (let k = 0; k < n; k++) m.appendChild(document.createElement('i')).className = k === i ? 'on' : '';
  } else {
    m.className = 'sp-leaf sp-leaf-line';
    const seg = m.appendChild(document.createElement('i'));
    seg.className = 'on';
    Object.assign(seg.style, { left: `${(i / n) * 100}%`, width: `${100 / n}%` });
  }
  return m;
}

/** A word's letters and the soft hyphens inside it; an apostrophe only between letters (Musk’s). */
const IN_WORD = /[\p{L}\p{N}\u00ad]/u;
const inWord = (t: string, i: number) =>
  IN_WORD.test(t[i] ?? '') || (/['’]/.test(t[i] ?? '') && IN_WORD.test(t[i - 1] ?? '') && IN_WORD.test(t[i + 1] ?? ''));

/**
 * 2.1.2.8: takes the soft hyphens out of the word at (x, y), so iOS sees one word when a long press
 * picks it. A word Spread has actually broken across two lines keeps them (taking them out would
 * move the line). A Pos doesn't count soft hyphens, so places in the book stay where they were.
 */
export function unhyphenateAt(view: HTMLElement, x: number, y: number): boolean {
  const at = document.caretRangeFromPoint?.(x, y);
  const node = at?.startContainer;
  if (!node || node.nodeType !== 3 || !view.contains(node)) return false;
  const t = node as Text;
  const d = t.data;
  let s = at.startOffset;
  let e = s;
  while (s > 0 && inWord(d, s - 1)) s--;
  while (e < d.length && inWord(d, e)) e++;
  const word = d.slice(s, e);
  if (!word.includes('\u00ad')) return false;
  const r = document.createRange();
  r.setStart(t, s);
  r.setEnd(t, e);
  const tops = new Set([...r.getClientRects()].filter((q) => q.width > 0.5).map((q) => Math.round(q.top)));
  if (tops.size > 1) return false;
  t.replaceData(s, e - s, word.replace(/\u00ad/g, ''));
  return true;
}

const hasSelection = () => {
  const s = document.getSelection();
  return !!s && !s.isCollapsed && s.toString().trim().length > 0;
};

/** Main-thread crop (no render worker): the page part drawn and themed, like the workers do. */
async function drawCrop(
  doc: PDFDocumentProxy,
  n: number,
  scale: number,
  ratio: number,
  crop: { x: number; y: number; w: number; h: number } | null,
  theme: ReaderTheme,
): Promise<HTMLCanvasElement> {
  const p = await doc.getPage(n);
  const viewport = p.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = crop ? crop.w : Math.round(viewport.width * ratio);
  canvas.height = crop ? crop.h : Math.round(viewport.height * ratio);
  const dx = crop ? -crop.x * ratio : 0;
  const dy = crop ? -crop.y * ratio : 0;
  const task = p.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, dx, dy], background: '#ffffff' });
  await task.promise;
  const imgs = theme !== 'light' ? toCanvasSpace(await pageImageMatrices(p, task), viewport.transform, ratio, dx, dy) : [];
  const out = tintCanvas(canvas, theme, imgs);
  out.className = 'sp-img';
  return out;
}

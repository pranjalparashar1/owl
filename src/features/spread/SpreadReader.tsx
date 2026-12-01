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
 * reader bars. No pinch (2.1.1.1): the stepper sets the text size.
 *
 * Text comes from the render workers (extract.ts), so building a page never stalls the main
 * thread on pdf.js; figures and scans are crops drawn there with the theme baked in.
 */
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { pdfjs, type PDFDocumentProxy } from '../../lib/pdfjs';
import { RenderPool, bitmapCanvas } from '../../lib/renderPool';
import { isInverted, tintCanvas } from '../../lib/tint';
import { pageImageMatrices, toCanvasSpace } from '../../lib/pageImages';
import { readOutline } from '../../lib/outline';
import { prefersReducedMotion } from '../../hooks/useFocusTrap';
import { clearTextSelection } from '../../hooks/useTextSelection';
import type { OutlineItem, ReaderHandle, ReaderProps } from '../../components/readerTypes';
import type { ReaderTheme } from '../../types';
import type { PageFlow, TextBlock } from './extract';
import { flowOf } from './flowPage';
import { addPage, setBookWords, type BookWords } from './vocab';
import {
  atColumnTop,
  cmpPos,
  columnCount,
  columnOfPos,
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
const WORDS_CACHE = 'owl-spread-words-v2'; // 2.1.3.6: v2 adds text sizes and repeated lines
const wordsKey = (id: string) => `${location.origin}/__owl/words/${encodeURIComponent(id)}`;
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
const LINE = 1.5;

/** 2.1.3.15: a file name as a running head: no pirate-site stamp, extension or underscores. */
const cleanTitle = (t: string) =>
  t
    .replace(/oceanofpdf(\.com)?/gi, '')
    .replace(/\.pdf$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '')
    .replace(/\s{2,}/g, ' ');

interface Sec {
  start: Pos;
  /** where the next section starts (exclusive end of this one) */
  end: Pos;
  /** the book's end is in this section */
  last: boolean;
  /** global screen index of its first screen, and how many it has */
  first: number;
  screens: number;
  wrap: HTMLDivElement | null;
  flow: HTMLDivElement | null;
}

type Props = ReaderProps;

const SpreadReader = memo(
  forwardRef<ReaderHandle, Props>(function SpreadReader(props, ref) {
    const { data, theme } = props;
    const fontPx = props.textSize ?? 19;
    const propsRef = useRef(props);
    propsRef.current = props;

    const viewRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const probeRef = useRef<HTMLDivElement>(null);
    const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
    const [pool, setPool] = useState<RenderPool | null | undefined>(undefined);
    const [outline, setOutline] = useState<OutlineItem[] | null>(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    const [busy, setBusy] = useState(true);
    const [lang, setLang] = useState('en');

    // ---- the book: one copy on the main thread (outline, page text) and one in a render worker
    useEffect(() => {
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
    }, [data]);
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
    const numPages = doc?.numPages ?? 0;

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
      [doc, pool, wordsGen],
    );

    // ---- chunks: CHUNK pages, restarting at each chapter
    const chapters = useRef(new Set<number>());
    const outlineRef = useRef<OutlineItem[] | null>(null);
    outlineRef.current = outline;
    useEffect(() => {
      chapters.current = new Set((outline ?? []).filter((o) => o.depth === 0 && o.page > 1).map((o) => o.page));
    }, [outline]);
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
    const geo = useRef<Geometry & { vw: number; top: number; left: number }>({
      colW: 0,
      colH: 0,
      pitch: 0,
      cols: 1,
      font: 19,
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
      const lh = fontPx * LINE;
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
        vw: w,
        top: top + Math.floor((h - top - bottom - colH) / 2),
        left: sideL,
      };
    }, [size, fontPx]);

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
      Object.assign(flow.style, {
        top: `${g.top}px`,
        left: `${g.left}px`,
        width: `${g.colW}px`,
        height: `${g.colH}px`,
        columnWidth: `${g.colW}px`,
        columnGap: `${g.pitch - g.colW}px`,
        fontSize: `${g.font}px`,
        lineHeight: `${g.font * LINE}px`,
      });
      // 2.1.3.15: a chapter opens about a fifth of the way down its page, in whole lines
      const lh = g.font * LINE;
      flow.style.setProperty('--sp-sink', `${Math.max(1, Math.round((g.colH * 0.2) / lh)) * lh}px`);
      wrap.appendChild(flow);
      return { wrap, flow };
    };

    /** 2.1.3.15: a book's running head (the chapter, else the book's title) over each page and its
     * folio (the page number the bars show) at the outer foot. They sit in the margins beside the
     * text, outside the columns, so the typesetting and every position stay exactly as they were.
     * A chapter's opening page has no head, as in print. */
    const furnish = (wrap: HTMLDivElement, flow: HTMLDivElement, keep: number, next: Pos, g: typeof geo.current) => {
      const fr = flow.getBoundingClientRect();
      const colOf = (el: Element) => {
        const r = el.getClientRects()[0];
        return r ? Math.floor((r.left - fr.left + 1) / g.pitch) : -1;
      };
      const opens = new Set([...flow.querySelectorAll('.sp-open')].map(colOf));
      const chaps = (outlineRef.current ?? []).filter((o) => o.depth === 0).sort((a, b) => a.page - b.page);
      const bookTitle = cleanTitle(propsRef.current.book.title);
      const frag = document.createDocumentFragment();
      for (let k = 0; k < keep; k++) {
        const top = posAtColumn(flow, k, g.pitch);
        const after = (k + 1 < keep ? posAtColumn(flow, k + 1, g.pitch) : null) ?? next;
        const from = top?.page ?? after.page;
        const folio = Math.min(numPages, Math.max(from, after.b === 0 && after.c === 0 ? after.page - 1 : after.page));
        const x = k * g.pitch + g.left;
        if (!opens.has(k)) {
          let head = bookTitle;
          for (const c of chaps) if (c.page <= from) head = c.title;
          if (head) {
            const h = document.createElement('div');
            h.className = 'sp-rh';
            h.textContent = head;
            Object.assign(h.style, { left: `${x}px`, width: `${g.colW}px`, bottom: `calc(100% - ${g.top}px)` });
            frag.appendChild(h);
          }
        }
        const f = document.createElement('div');
        f.className = 'sp-folio';
        f.textContent = String(folio);
        Object.assign(f.style, { left: `${x}px`, width: `${g.colW}px`, top: `${g.top + g.colH}px` });
        frag.appendChild(f);
      }
      wrap.appendChild(frag);
    };

    /** Lays out a section: from `start`, to `end` when known, else to its run's end (plus the
     * next run's start, to fill the last page). */
    const build = useCallback(
      async (start: Pos, end: Pos | null, g0: number): Promise<Sec | null> => {
        const g = geo.current;
        const last = end ? (end.b === 0 && end.c === 0 ? end.page - 1 : end.page) : chunkEnd(start.page);
        const look = !end && last < numPages && !chapters.current.has(last + 1);
        const pages: number[] = [];
        for (let n = start.page; n <= last + (look ? 1 : 0); n++) pages.push(n);
        const fl = (await Promise.all(pages.map(getFlow))).filter(Boolean) as PageFlow[];
        if (g0 !== gen.current) return null;
        const { wrap, flow } = newFlowEl();
        wrap.style.visibility = 'hidden';
        trackRef.current!.appendChild(wrap);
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
          if (g.cols === 2 && keep % 2) keep++;
          if (keep >= n) {
            keep = n;
            next = { page: last + 2, b: 0, c: 0 };
          } else next = posAtColumn(flow, keep, g.pitch) ?? { page: last + 2, b: 0, c: 0 };
        }
        keep = Math.max(1, keep);
        furnish(wrap, flow, keep, next, g);
        const screens = Math.ceil(keep / g.cols);
        wrap.style.width = `${screens * g.vw}px`;
        return { start, end: next, last: next.page > numPages, first: 0, screens, wrap, flow };
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [chunkEnd, numPages, getFlow, lang],
    );

    const place = (s: Sec) => {
      if (s.wrap) {
        s.wrap.style.transform = `translateX(${s.first * geo.current.vw}px)`;
        s.wrap.style.visibility = '';
      }
    };
    const secAt = (k: number) => chain.current.find((s) => k >= s.first && k < s.first + s.screens) ?? null;

    // ---- figures and scan strips: crops drawn in the theme
    const drawSec = useCallback(
      async (s: Sec, th: ReaderTheme, into?: Map<HTMLElement, HTMLCanvasElement>) => {
        if (!s.flow || !doc) return;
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
            const crop = { x: x0 * pw * scale, y: y0 * ph * scale, w: Math.round(w * ratio), h: Math.round(h * ratio) };
            let canvas: HTMLCanvasElement | null = null;
            if (pool && !pool.broken) {
              const bmp = await pool.render({ page: n, scale, ratio, theme: th, crop, bias: -5 }).promise;
              if (bmp) canvas = bitmapCanvas(bmp, 'sp-img');
            } else canvas = await drawCrop(doc, n, scale, ratio, crop, th).catch(() => null);
            if (!canvas) return;
            if (into) into.set(fig, canvas);
            else {
              fig.replaceChildren(canvas);
              fig.dataset.theme = th;
            }
          }),
        );
      },
      [doc, pool],
    );

    // ---- position
    const report = useCallback(
      (turned: boolean) => {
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
        p.onProgressChange({
          pdfPage: page,
          pdfY: Math.round(y * 1000) / 1000,
          percentage: Math.round((page / numPages) * 1000) / 10,
        });
        if (turned) p.onPageTurn();
      },

      [numPages],
    );
    const posRef = useRef<Pos | null>(null);
    const anchorRef = useRef<Pos | null>(null);

    const setTrack = (x: number, animate: boolean) => {
      const t = trackRef.current;
      if (!t) return;
      t.style.transition = animate && !prefersReducedMotion() ? `transform ${TURN_MS}ms ${TURN_EASE}` : 'none';
      t.style.transform = `translate3d(${-x}px,0,0)`;
    };

    /** Lays out the neighbours of the current section and drops sections two away. */
    const tending = useRef(false);
    const tend = useCallback(async () => {
      if (tending.current) return;
      tending.current = true;
      const g0 = gen.current;
      try {
        for (let guard = 0; guard < 4; guard++) {
          if (g0 !== gen.current) return;
          const ch = chain.current;
          const cur = secAt(screen.current);
          if (!cur) return;
          const i = ch.indexOf(cur);
          // mount what's next to the reader, forward first
          const want = [ch[i + 1], ch[i - 1]].filter((s): s is Sec => !!s && !s.wrap);
          if (want.length) {
            const s = want[0];
            const b = await build(s.start, s.end, g0);
            if (!b || g0 !== gen.current) return;
            s.wrap = b.wrap;
            s.flow = b.flow;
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
            const b = await build({ page: startPage, b: 0, c: 0 }, cur.start, g0);
            if (!b || g0 !== gen.current) return;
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
      }
    }, [build, chunkStart, drawSec]);

    /** Lays the book out afresh with `target` on screen (open, jump, new text size or screen). */
    const openAt = useCallback(
      async (target: Pos) => {
        if (!doc || !size.w || !trackRef.current) return;
        const g0 = ++gen.current;
        computeGeo();
        setBusy(true);
        const page = Math.min(Math.max(1, target.page), doc.numPages);
        const s = await build({ page: chunkStart(page), b: 0, c: 0 }, null, g0);
        if (!s || g0 !== gen.current) return;
        for (const old of chain.current) old.wrap?.remove();
        chain.current = [s];
        const col = Math.max(
          0,
          Math.min(s.screens * geo.current.cols - 1, columnOfPos(s.flow!, { ...target, page }, geo.current.pitch)),
        );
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
      [doc, size.w, computeGeo, build, chunkStart, drawSec, report, tend],
    );

    // first open, at the saved spot (or the one handed over from Classic)
    const opened = useRef(false);
    useEffect(() => {
      if (!doc || pool === undefined || outline === null || !size.w) return;
      const p = propsRef.current;
      const at = p.startAt ?? { page: p.book.progress.pdfPage ?? 1, y: p.book.progress.pdfY ?? 0 };
      const target = opened.current && posRef.current ? posRef.current : null;
      opened.current = true;
      const page = Math.min(Math.max(1, at.page), doc.numPages);
      if (target) void openAt(target);
      else void getFlow(page).then((f) => openAt(f ? posFromY(f, at.y) : { page, b: 0, c: 0 }));
      // re-runs on a new text size or screen size: same place, new pages
    }, [doc, pool, outline, size.w, size.h, fontPx, openAt, getFlow]);

    // ---- turning
    const animating = useRef(false);
    const go = useCallback(
      (to: number) => {
        const target = secAt(to);
        if (!target?.wrap) {
          // not laid out yet (or the book's edge): a small bounce shows it's there or the end
          setTrack(screen.current * geo.current.vw, true);
          if (!target) return;
          void tend();
          return;
        }
        const turned = to !== screen.current;
        if (turned) anchorRef.current = null;
        screen.current = to;
        animating.current = true;
        setTrack(to * geo.current.vw, true);
        const done = () => {
          animating.current = false;
          report(turned);
          void tend();
        };
        if (prefersReducedMotion()) done();
        else window.setTimeout(done, TURN_MS + 20);
      },
      [report, tend],
    );
    const next = useCallback(() => go(screen.current + 1), [go]);
    const prev = useCallback(() => go(screen.current - 1), [go]);

    // pointers: swipe and tap zones (no pinch since 2.1.1.1)
    useEffect(() => {
      const el = viewRef.current!;
      const pts = new Map<number, { x: number; y: number }>();
      let start: { x: number; y: number; t: number } | null = null;
      let mode: 'none' | 'drag' | 'pinch' | 'scroll' = 'none';
      let dx = 0;
      let raf = 0;
      let hist: Array<{ x: number; t: number }> = [];
      const write = () => {
        raf = 0;
        const t = trackRef.current;
        if (!t || mode !== 'drag' || !start) return;
        // past the first or last page the page resists, like iOS's rubber band
        const edge = (dx > 0 && !secAt(screen.current - 1)?.wrap) || (dx < 0 && !secAt(screen.current + 1)?.wrap);
        const d = edge ? Math.sign(dx) * Math.pow(Math.abs(dx), 0.7) : dx;
        setTrack(screen.current * geo.current.vw - d, false);
      };
      const down = (e: PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        // 2.1.2.4: a primary pointer means no other finger is down. A finger whose up never
        // reached us (iOS's text selection takes the touch over, or the word under it is
        // re-wrapped mid-press) stayed in `pts`, so every later touch counted as a second finger:
        // a "pinch" that never ended, and no swipe or tap worked again.
        if (e.isPrimary) pts.clear();
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size >= 2) {
          // 2.1.1.1 (pranjal): no pinch in Spread; two fingers only put a half-done swipe back.
          // Text size is the stepper's job.
          if (mode === 'drag') setTrack(screen.current * geo.current.vw, true);
          mode = 'pinch';
          start = null;
          return;
        }
        if (animating.current) {
          // a touch mid-turn lands the turn at once and starts from there
          setTrack(screen.current * geo.current.vw, false);
        }
        start = { x: e.clientX, y: e.clientY, t: performance.now() };
        hist = [{ x: e.clientX, t: start.t }];
        mode = 'none';
        dx = 0;
      };
      const move = (e: PointerEvent) => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (!start || pts.size !== 1) return;
        const mx = e.clientX - start.x;
        const my = e.clientY - start.y;
        if (mode === 'none') {
          if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my) * 1.2 && !hasSelection()) mode = 'drag';
          else if (Math.abs(my) > 12) mode = 'scroll';
        }
        if (mode === 'drag') {
          dx = mx;
          hist.push({ x: e.clientX, t: performance.now() });
          if (hist.length > 6) hist.shift();
          if (!raf) raf = requestAnimationFrame(write);
        }
      };
      const up = (e: PointerEvent) => {
        if (!pts.has(e.pointerId)) return;
        pts.delete(e.pointerId);
        // 2.1.0.2: a drag frame still queued would run after the turn starts and pin the track
        // where the finger was, mid-turn (the "frozen halfway" page), so drop it
        if (raf && !pts.size) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        if (mode === 'pinch') {
          if (pts.size) return; // wait for the last finger
          mode = 'none';
          start = null;
          return;
        }
        if (!start || e.type === 'pointercancel') {
          if (mode === 'drag') setTrack(screen.current * geo.current.vw, true);
          start = null;
          return;
        }
        const s = start;
        start = null;
        if (mode === 'drag') {
          const h0 = hist[0];
          const h1 = hist[hist.length - 1];
          const v = (h1.x - h0.x) / Math.max(1, h1.t - h0.t); // px per ms
          const far = Math.abs(dx) > geo.current.vw * 0.22;
          const fast = Math.abs(v) > 0.3 && Math.sign(v) === Math.sign(dx);
          if (far || fast) go(screen.current + (dx < 0 ? 1 : -1));
          else setTrack(screen.current * geo.current.vw, true);
          return;
        }
        if (mode !== 'none') return;
        const moved = Math.hypot(e.clientX - s.x, e.clientY - s.y);
        if (moved > 10 || performance.now() - s.t > 450) return;
        if (hasSelection()) {
          // this tap puts the selection away. 2.1.2.4: Owl does it, not iOS: under touch-action
          // none iOS can leave it up, and while it stays every swipe and tap is ignored
          clearTextSelection();
          return;
        }
        const x = e.clientX / Math.max(1, el.clientWidth);
        // 2.1.3.9: 30% -> 20% (taps meant for the bars turned pages); 2.1.3.11: 25%, 20% was too little
        if (x < TURN_ZONE) go(screen.current - 1);
        else if (x > 1 - TURN_ZONE) go(screen.current + 1);
        else propsRef.current.onTap();
      };
      el.addEventListener('pointerdown', down, { passive: true });
      el.addEventListener('pointermove', move, { passive: true });
      // on window: an up over the Look up pill, or on a node that left the page, still counts
      window.addEventListener('pointerup', up, { passive: true });
      window.addEventListener('pointercancel', up, { passive: true });
      // iOS's own page zoom: touch-action: none should stop it; WebKit's gesture events make sure
      const noZoom = (e: Event) => e.preventDefault();
      el.addEventListener('gesturestart', noZoom);
      return () => {
        el.removeEventListener('gesturestart', noZoom);
        el.removeEventListener('pointerdown', down);
        el.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        cancelAnimationFrame(raf);
      };
    }, [go]);

    // 2.1.2.8: a long press selects the whole word. iOS ends a word at the soft hyphens Spread puts
    // in for justified lines (2.1.2.1), so a press selected one syllable; 2.1.2.7 widened the
    // selection afterwards, but iOS put its own back on release ("mo" of moment). Now the word
    // under the finger loses its soft hyphens the moment it's touched, before iOS picks a word.
    useEffect(() => {
      const el = viewRef.current;
      if (!el) return;
      const down = (e: PointerEvent) => {
        if (e.isPrimary) unhyphenateAt(el, e.clientX, e.clientY);
      };
      el.addEventListener('pointerdown', down, { passive: true });
      return () => el.removeEventListener('pointerdown', down);
    }, []);

    // keyboard
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        if ((e.target as HTMLElement)?.closest?.('input, textarea')) return;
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

    // ---- page previews for the scrub card
    const previews = useRef(new Map<number, string>());
    const previewUrl = useCallback(
      async (n: number) => {
        if (!doc || n < 1 || n > doc.numPages) return null;
        const key = n;
        const hit = previews.current.get(key);
        if (hit) return hit;
        let canvas: HTMLCanvasElement | null = null;
        if (pool && !pool.broken) {
          const b = await pool.render({ page: n, scale: 1, ratio: 1, width: 264, theme: themeRef.current, bias: -10 }).promise;
          if (b) canvas = bitmapCanvas(b);
        } else {
          const p = await doc.getPage(n);
          const vp = p.getViewport({ scale: 1 });
          canvas = await drawCrop(doc, n, 264 / vp.width, 1, null, themeRef.current).catch(() => null);
        }
        if (!canvas) return null;
        const blob = await new Promise<Blob | null>((r) => canvas!.toBlob(r, 'image/jpeg', 0.8));
        canvas.width = 0;
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        previews.current.set(key, url);
        return url;
      },
      [doc, pool],
    );
    useEffect(() => {
      const map = previews.current;
      return () => {
        for (const u of map.values()) URL.revokeObjectURL(u);
        map.clear();
      };
    }, [theme]);

    const getPageText = useCallback(
      async (n: number) => {
        const f = await getFlow(n);
        if (!f) throw new Error('No such page');
        return f.blocks
          .filter((b): b is TextBlock => b.k !== 'fig')
          .map((b) => b.runs.map((r) => r.t).join(''))
          .join('\n');
      },
      [getFlow],
    );

    useImperativeHandle(
      ref,
      () => ({
        goToPage: (n, frac = 0) => {
          if (!doc) return;
          const page = Math.min(Math.max(1, Math.round(n)), doc.numPages);
          void getFlow(page).then((f) => openAt(f ? posFromY(f, frac) : { page, b: 0, c: 0 }));
        },
        zoom: () => {},
        previewUrl,
        getPageText,
        getDocument: () => doc,
        getOutline: async () => outline ?? [],
        prepareTheme,
        getPosition: () => {
          const p = posRef.current;
          if (!p) return null;
          return { page: p.page, y: yFromPos(flowsDone.current.get(p.page), p) };
        },
      }),
      [doc, getFlow, openAt, previewUrl, getPageText, outline, prepareTheme],
    );

    return (
      <div ref={viewRef} className="sp-view" data-busy={busy || undefined}>
        <div ref={probeRef} className="safe-probe sp-probe" aria-hidden />
        <div ref={trackRef} className="sp-track" />
      </div>
    );
  }),
);
export default SpreadReader;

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
  const imgs = isInverted(theme) ? toCanvasSpace(await pageImageMatrices(p, task), viewport.transform, ratio, dx, dy) : [];
  const out = tintCanvas(canvas, theme, imgs);
  out.className = 'sp-img';
  return out;
}

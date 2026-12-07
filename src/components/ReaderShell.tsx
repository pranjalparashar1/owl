import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { BookPoint, BookRecord, ClipRange, ClipRecord, ReaderLocation, ReaderTheme, ReadingProgress } from '../types';
import { getBookFile, putClip, touchBook, updateProgress } from '../db/libraryDb';
import { nearbyTerms } from '../lib/terms';
import { comparePoints, pointAt } from '../features/clip/points';
import { clearTextSelection, useTextSelection } from '../hooks/useTextSelection';
import { useOrientation } from '../hooks/useOrientation';
import { clearPageHighlight, usePageHighlight } from '../hooks/usePageHighlight';
import { prefersReducedMotion } from '../hooks/useFocusTrap';
import { DEFAULT_TEXT_SIZE, TEXT_SIZES, type ReadingMode, type Settings } from '../lib/settings';
import SelectionActions, { LookupPill } from './SelectionActions';
import LookupDrawer, { type LookupRequest, type PerchState } from './LookupDrawer';
import SettingsPanel from './SettingsPanel';
import ChapterMenu from './ChapterMenu';
import { chapterLabel, chapterLevel, chapterTitleAt } from '../lib/chapters';
import Scrubber from './Scrubber';
import { ErrorScreen } from './ErrorBoundary';
import { HapticSwitch } from './HapticSwitch';
import type { OutlineItem, ReaderHandle } from './readerTypes';
import { BackIcon, ChevronDown, GearIcon, PerchIcon, ScissorsIcon } from './icons';

interface Props {
  book: BookRecord;
  settings: Settings;
  onSettings: (patch: Partial<Settings>) => void;
  onBack: () => void;
}
const SAVE_DEBOUNCE_MS = 600;
const THUMB_THROTTLE_MS = 70;
const SCRUB_CARD_W = 132; // preview card width in CSS px
/** 2.6.1 Perch: a book without chapters reads this many pages back; a chapter, at most PERCH_MAX */
const PERCH_AROUND = 9;
const PERCH_MAX = 40;

// PDF.js is ~450 kB: keep it out of the library screen's first load.
const PdfReader = lazy(() => import('./PdfReader'));
// 2.1: Spread mode, the text set as book pages (its own chunk; Classic never loads it)
const SpreadReader = lazy(() => import('../features/spread/SpreadReader'));
// Clip & Export (1.7) loads only when used: none of it is parsed during normal reading.
const ClipMode = lazy(() => import('../features/clip/ClipMode'));
const ExportSheet = lazy(() => import('../features/clip/ExportSheet'));
const ClipsSheet = lazy(() => import('../features/clip/ClipsSheet'));
// 2.4.5.2: Clip Mode in Spread (paragraphs of Spread's own pages, cut from the PDF behind them)
const ClipModeSpread = lazy(() => import('../features/clip/ClipModeSpread'));

export default function ReaderShell({ book, settings, onSettings, onBack }: Props) {
  const [file, setFile] = useState<{ data: ArrayBuffer; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [barsOpen, setBarsOpen] = useState(true);
  /** The bars have finished sliding out: only then do they turn `visibility: hidden` (see barTransition). */
  const [barsParked, setBarsParked] = useState(false);
  const [location, setLocation] = useState<ReaderLocation | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const [lookupReq, setLookupReq] = useState<LookupRequest | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const readerRef = useRef<ReaderHandle>(null);
  const orientation = useOrientation();
  const selection = useTextSelection();
  const pageHighlight = usePageHighlight();
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [chaptersOpen, setChaptersOpen] = useState(false);
  /** The theme being drawn ahead of a switch: the swatch moves at once, the screen when ready. */
  const [pendingTheme, setPendingTheme] = useState<ReaderTheme | null>(null);
  const [pageTerms, setPageTerms] = useState<string[]>([]);
  /** Clip Mode: null = reading; otherwise the range to start from (null = what's on screen). */
  const [clip, setClip] = useState<{ initial: ClipRange | null } | null>(null);
  const [exportRange, setExportRange] = useState<ClipRange | null>(null);
  /** Where the Export sheet was opened from (a saved clip's sheet has no Save to clips). */
  const [exportFrom, setExportFrom] = useState<'clip' | 'selection' | 'clips'>('clip');
  const [clipsOpen, setClipsOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    touchBook(book.id).catch(() => {});
    getBookFile(book.id)
      .then((f) => {
        if (!alive) return;
        if (f) setFile({ data: f.data, name: f.name });
        else setError('The file for this book is missing. Try importing it again.');
      })
      .catch(() => alive && setError("Couldn't read this book from storage."));
    return () => {
      alive = false;
    };
  }, [book.id]);

  // ---- the single progress funnel: debounce writes, flush when the app is backgrounded
  // 2.5.1: every report is the whole position and replaces the last one (no merging)
  const pending = useRef<ReadingProgress | null>(null);
  /** the latest position reported (the book's saved one until the reader reports) */
  const latest = useRef<ReadingProgress>(book.progress);
  const timer = useRef<number | undefined>(undefined);
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (p)
      updateProgress(book.id, p).catch((e) => {
        // kept for the next save (a page turn or leaving the app), unless a newer one came
        console.warn('Owl: reading position not saved, will retry', e);
        pending.current ??= p;
      });
  }, [book.id]);
  const onProgressChange = useCallback(
    (p: ReadingProgress) => {
      pending.current = latest.current = p;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_DEBOUNCE_MS);
    },
    [flush],
  );
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  const onLocation = useCallback((loc: ReaderLocation) => setLocation(loc), []);

  // ---- 2.1 reading modes: the new reader opens where the old one was
  // 2.5: an EPUB has no pages to show as they are: it's always read in Spread
  const epub = book.format === 'epub';
  const spread = epub || settings.readingMode === 'spread';
  const [startAt, setStartAt] = useState<BookPoint | null>(null);
  const onMode = (mode: ReadingMode) => {
    if (mode === settings.readingMode) return;
    const at = readerRef.current?.getPosition() ?? null;
    if (at) {
      setStartAt(at);
      onProgressChange({ percentage: latest.current.percentage, pdfPage: at.page, pdfY: Math.round(at.y * 1000) / 1000 });
    }
    setLocation(null);
    setSettingsOpen(false);
    onSettings({ readingMode: mode });
  };
  const textSizeRef = useRef(settings.textSize);
  textSizeRef.current = settings.textSize;
  const onTextSize = useCallback(
    (dir: 1 | -1 | 0) => {
      const next = dir === 0 ? DEFAULT_TEXT_SIZE : Math.min(TEXT_SIZES.length - 1, Math.max(0, textSizeRef.current + dir));
      if (next !== textSizeRef.current) onSettings({ textSize: next });
    },
    [onSettings],
  );

  // ---- Clip Mode: works directly on the reader's one scroll layout (a passage can run across a
  // page break), with no layout switch.
  const selectionRange = (): ClipRange | null => {
    const sel = document.getSelection();
    const rects = sel && sel.rangeCount ? [...sel.getRangeAt(0).getClientRects()].filter((r) => r.height > 0) : [];
    if (!rects.length) return null;
    const first = rects[0];
    const last = rects[rects.length - 1];
    const a = pointAt(first.top + 1);
    const b = pointAt(last.bottom - 1);
    return a && b && comparePoints(a, b) <= 0 ? { start: a, end: b } : null;
  };
  const enterClip = (initial: ClipRange | null) => {
    setSettingsOpen(false);
    setBarsOpen(false);
    setExportRange(null);
    setClip({ initial });
  };
  /** One tap from a text selection: the Export sheet, with the selected lines already clipped. */
  const clipSelection = async () => {
    if (spread) {
      // 2.4.5.2: the paragraphs the selection touches, whole, straight to Export (as Classic)
      const { selectionSpan, toClip } = await import('../features/clip/spreadText');
      const span = selectionSpan(readerRef.current?.spreadClip);
      clearTextSelection();
      if (!span) return enterClip(null);
      setExportFrom('selection');
      return setExportRange(toClip(span));
    }
    const raw = pageHighlight.block ? pageHighlight.range.current : selectionRange();
    clearTextSelection();
    clearPageHighlight();
    const doc = readerRef.current?.getDocument();
    if (!raw || !doc) return enterClip(raw);
    const { lineBounds } = await import('../features/clip/layout');
    setExportFrom('selection');
    setExportRange(await lineBounds(doc, raw).catch(() => raw));
  };
  const saveClipRange = async (range: ClipRange) => {
    const doc = readerRef.current?.getDocument();
    const passage = readerRef.current?.passage;
    if (!doc && passage) {
      // 2.5, EPUB: titled from the book's own text
      const { preview } = await import('../features/clip/text');
      const { title, previewText } = preview(await passage(range).catch(() => []));
      await putClip({
        id: crypto.randomUUID(),
        bookId: book.id,
        startPage: range.start.page,
        startY: range.start.y,
        endPage: range.end.page,
        endY: range.end.y,
        title,
        previewText,
        createdAt: Date.now(),
        flow: readerRef.current?.flow?.id,
      });
      return;
    }
    if (!doc) return;
    const { saveClip } = await import('../features/clip/save');
    await saveClip(doc, book.id, range);
  };
  /** 2.5.1: an EPUB clip saved in another page cut (its pages point at other words now) */
  const staleClip = (c: ClipRecord) => {
    const f = readerRef.current?.flow;
    return !!f && !!c.flow && c.flow !== f.id;
  };
  const goToClip = (c: ClipRecord) => {
    setClipsOpen(false);
    const f = readerRef.current?.flow;
    if (f && staleClip(c)) readerRef.current?.goToPage(f.chapterStart(c.startPage), 0);
    else readerRef.current?.goToPage(c.startPage, Math.max(0, c.startY - 0.05));
  };
  const locationRef = useRef(location);
  locationRef.current = location;

  // ---- theme: draw the visible pages in the new theme first, then switch everything in one
  // commit inside a View Transition, so iOS crossfades two finished frames on the GPU.
  const themeSeq = useRef(0);
  const onTheme = async (theme: ReaderTheme) => {
    if (theme === settings.theme && !pendingTheme) return;
    const seq = ++themeSeq.current;
    setPendingTheme(theme);
    await readerRef.current?.prepareTheme(theme).catch(() => {});
    if (seq !== themeSeq.current) return; // tapped another swatch meanwhile
    const apply = () =>
      flushSync(() => {
        setPendingTheme(null);
        onSettings({ theme });
      });
    if (document.startViewTransition && !prefersReducedMotion()) document.startViewTransition(apply);
    else apply();
  };

  // ---- chapters for the title menu, once the PDF is open
  const docReady = !!location;
  useEffect(() => {
    if (!docReady) return;
    let alive = true;
    readerRef.current
      ?.getOutline()
      .then((o) => alive && setOutline(o))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [docReady]);

  const chapter = chapterLabel(outline, location?.page ?? 1);

  const clipOpen = useRef(false);
  clipOpen.current = !!clip;
  const blockRef = useRef(false);
  blockRef.current = pageHighlight.block;
  const onTap = useCallback(() => {
    if (clipOpen.current) return; // in Clip Mode a tap picks a paragraph
    if (blockRef.current) return clearPageHighlight(); // a tap puts the page highlight away
    setBarsOpen((c) => !c);
    setSettingsOpen(false);
    setChaptersOpen(false);
  }, []);
  const onPageTurn = useCallback(() => setBarsOpen(false), []);

  // the pill clears the selection (the drawer covers the words; iOS's bar would float over it)
  const openLookup = (text: string) => {
    // the page the words are on (it may not be the "current" one)
    const node = document.getSelection()?.anchorNode;
    const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
    const host = el?.closest<HTMLElement>('.pdf-page, .sg');
    const onPage = Number(host?.dataset.page ?? host?.dataset.p) || locationRef.current?.page || 1;
    clearTextSelection();
    setPageTerms([]);
    setLookupReq((r) => ({ query: text, id: (r?.id ?? 0) + 1 }));
    // context chips: capitalised names near the selection (read through the reader's render gate)
    readerRef.current
      ?.getPageText(onPage)
      .then((t) => setPageTerms(nearbyTerms(t, text)))
      .catch(() => {});
  };
  const closeLookup = useCallback(() => setLookupReq(null), []);

  // ---- 2.6 Perch: the Owl button lists who and what the chapter names so far (2.6.1; text from
  // the reader, names from a worker, all of it a dynamic import: nothing loads before the first
  // tap). The first tap in a book also starts reading the whole book for "In this book", in the
  // reader's idle time.
  const [perch, setPerch] = useState<PerchState | null>(null);
  const stopIndex = useRef<(() => void) | null>(null);
  const perchSeq = useRef(0);
  useEffect(() => () => stopIndex.current?.(), []);
  const openPerch = async () => {
    const seq = ++perchSeq.current;
    const page = locationRef.current?.page ?? 1;
    const total = locationRef.current?.pageCount ?? 0;
    // 2.6.1 (pranjal): the chapter, from its start to this page (nothing ahead of the reader); a
    // book without chapters: the pages around this one
    const at = [...level].reverse().find((c) => c.page <= page);
    const epubStart = !at && level.length === 0 ? readerRef.current?.flow?.chapterStart(page) : undefined;
    const chapter = at ? at.title.trim() : epubStart ? '' : null;
    const from = Math.max(at?.page ?? epubStart ?? page - PERCH_AROUND, page - PERCH_MAX + 1, 1);
    const bookTerms = [book.title, book.author ?? ''].filter(Boolean);
    clearTextSelection();
    setPageTerms([]);
    setPerch((p) => ({ chapter, from, entities: null, recap: null, record: p?.record ?? null, book: bookTerms }));
    setLookupReq((r) => ({ query: '', id: (r?.id ?? 0) + 1, perch: true }));
    const reader = readerRef.current;
    try {
      if (!reader) throw new Error('No reader');
      const client = import('../features/perch/client');
      const pages: Array<{ page: number; text: string }> = [];
      // text only: Spread reads it without laying the pages out (the chapter can be 40 pages)
      for (let n = page; n >= from; n--)
        pages.push({ page: n, text: await reader.getPageText(n, { plain: true }).catch(() => '') });
      const { entities, recap } = await (await client).extractChapter(book.id, pages, bookTerms);
      if (seq === perchSeq.current) setPerch((p) => (p ? { ...p, entities, recap } : p));
    } catch {
      if (seq === perchSeq.current) setPerch((p) => (p ? { ...p, entities: [], recap: [] } : p));
    }
    if (stopIndex.current || !total) return;
    const { startIndexing } = await import('../features/perch/indexer');
    stopIndex.current ??= startIndexing({
      bookId: book.id,
      totalPages: total,
      flow: readerRef.current?.flow?.id,
      getText: (n) => readerRef.current?.getPageText(n, { idle: true }) ?? Promise.reject(new Error('No reader')),
      onProgress: (record) => setPerch((p) => (p ? { ...p, record } : p)),
    });
  };

  // the back chip (2.1.3.3), declared here for the riffle's callback below
  const [backTo, setBackTo] = useState<{ label: number; at: BookPoint } | null>(null);
  const jump = useRef<{ to: number; landed: number | null; at: number } | null>(null);
  // 2.2.1: a book riffle in Spread is a jump too; it has landed already, so the next page turn clears the chip
  const onRiffled = useCallback((fromLabel: number, from: BookPoint, toLabel: number) => {
    setBackTo({ label: fromLabel, at: from });
    jump.current = { to: toLabel, landed: toLabel, at: performance.now() };
  }, []);
  const readerProps = file && {
    book,
    data: file.data,
    fileName: file.name,
    theme: settings.theme,
    onProgressChange,
    onLocation,
    onTap,
    onPageTurn,
    onError: setError,
    startAt,
    textSize: TEXT_SIZES[settings.textSize],
    typeface: settings.typeface,
    nativeScroll: !settings.scrubber,
    onRiffled,
    clipping: !!clip,
  };
  // 2.2: Classic without the scrubber scrolls with the device's own scrolling; 2.2.9.13: Spread
  // without it has none, and nothing in its place (pranjal is watching how people navigate)
  const showScrubber = spread ? settings.spreadScrubber : settings.scrubber;
  /** 2.2: in a browser tab (not the Home Screen app, where a new window opens Safari's in-app sheet,
   * Learnings 35), the PDF itself in the browser's own viewer, for its zoom, find and print. */
  const inBrowser = !(matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone);
  const openInBrowser = () => {
    if (!file) return;
    const url = URL.createObjectURL(new Blob([file.data], { type: 'application/pdf' }));
    // opened in the click itself, or a popup blocker stops it
    window.open(url, '_blank', 'noopener');
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setSettingsOpen(false);
  };

  const pageCount = location?.pageCount ?? 0;

  const level = useMemo(() => chapterLevel(outline), [outline]);

  // ---- 2.1.3.3 back chip: after a jump (scrubber or chapter menu), "‹ 40" goes back to the exact
  // spot. It waits for the reader to land near the target, then the next page change clears it.
  const jumpTo = (n: number) => {
    const from = locationRef.current?.page;
    const at = readerRef.current?.getPosition();
    if (from && at && Math.abs(n - from) > 1) {
      setBackTo({ label: from, at });
      jump.current = { to: n, landed: null, at: performance.now() };
    }
    readerRef.current?.goToPage(n);
  };
  const goBack = () => {
    if (!backTo) return;
    jump.current = null;
    setBackTo(null);
    clearTextSelection(); // the chip unmounting under the finger can leave an empty selection that eats the next tap
    readerRef.current?.goToPage(backTo.at.page, backTo.at.y);
  };
  useEffect(() => {
    const j = jump.current;
    const p = location?.page;
    if (!j || !p) return;
    if (j.landed === null) {
      // landed: near the page asked for (Spread reports the page a screen ends on), or given up waiting
      if (Math.abs(p - j.to) <= 2 || performance.now() - j.at > 3000) j.landed = p;
    } else if (p !== j.landed) {
      jump.current = null;
      setBackTo(null);
    }
  }, [location?.page]);
  const footerRef = useRef<HTMLElement>(null);
  const [footerH, setFooterH] = useState(0);
  useLayoutEffect(() => {
    const el = footerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setFooterH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scrubValue = scrub ?? location?.page ?? 1;
  const scrubMax = Math.max(1, pageCount);
  const fill = scrubMax > 1 ? ((scrubValue - 1) / (scrubMax - 1)) * 100 : 0;

  // ---- live scrubber preview: the page under the thumb, from the reader's preview cache (drawn
  // next in line when missing). Throttled; only the newest request may paint, so drags never queue.
  const scrubRef = useRef<number | null>(null);
  scrubRef.current = scrub;
  const thumbHost = useRef<HTMLDivElement>(null);
  const thumbSeq = useRef(0);
  const thumbTimer = useRef<number | undefined>(undefined);
  const lastThumbAt = useRef(0);
  const wantThumb = useRef(1);
  const fireThumb = useCallback(() => {
    thumbTimer.current = undefined;
    lastThumbAt.current = performance.now();
    const n = wantThumb.current;
    const seq = ++thumbSeq.current;
    readerRef.current?.previewUrl(n).then((url) => {
      if (seq !== thumbSeq.current || !url || scrubRef.current === null) return;
      const img = new Image();
      img.src = url;
      img.alt = '';
      thumbHost.current?.replaceChildren(img);
      thumbHost.current?.setAttribute('data-page', String(n));
    });
  }, []);
  const onScrubInput = (n: number) => {
    if (scrubRef.current === null) thumbHost.current?.replaceChildren(); // new drag: no stale page
    setScrub(n);
    wantThumb.current = n;
    const wait = THUMB_THROTTLE_MS - (performance.now() - lastThumbAt.current);
    if (wait <= 0) fireThumb();
    else thumbTimer.current ??= window.setTimeout(fireThumb, wait);
  };
  /** Closes the scrub card and returns the page it was showing (null when it was closed). */
  const closeScrub = () => {
    const target = scrubRef.current;
    if (target === null) return null;
    window.clearTimeout(thumbTimer.current);
    thumbTimer.current = undefined;
    thumbSeq.current++; // late thumbnails must not repaint the closed card
    scrubRef.current = null;
    setScrub(null);
    return target;
  };
  const commitScrub = () => {
    const target = closeScrub();
    if (target !== null) jumpTo(target);
  };
  useEffect(() => () => window.clearTimeout(thumbTimer.current), []);

  const barsShown = barsOpen && !clip; // Clip Mode has its own toolbar
  const footerShown = barsShown && showScrubber;
  // 2.0.7: on iOS a tap on the scrubber's track moves it after touchend, so the scrub card opens
  // with no release left to close it. Hiding the reader bars drops it without turning the page.
  useEffect(() => {
    if (!barsShown) closeScrub();
  }, [barsShown]);
  const onBarSlid = (e: React.TransitionEvent) => {
    if (e.target === e.currentTarget && e.propertyName === 'transform') setBarsParked(!barsShown);
  };
  // 2.1.3.5: no-callout: a long press on the bars selected their text and opened Look up
  const barBase = 'no-callout fixed inset-x-0 z-30 border-line bg-reader-bar will-change-transform';

  return (
    <div
      className="reader-shell fixed inset-0 overflow-hidden"
      data-face={settings.typeface}
      style={{ background: 'var(--reader-bg)' }}
    >
      {/* 2.5.5.1 (pranjal): while Settings is open the page behind it takes no touch, selection or focus */}
      <div className="absolute inset-0" inert={settingsOpen}>
        <Suspense fallback={null}>
          {readerProps &&
            (spread ? (
              <SpreadReader key="spread" ref={readerRef} {...readerProps} />
            ) : (
              <PdfReader key="classic" ref={readerRef} {...readerProps} />
            ))}
        </Suspense>
      </div>

      {error && (
        <div className="absolute inset-0 z-[60]">
          <ErrorScreen title="Couldn't open this book" message={error} onBack={onBack} />
        </div>
      )}

      {/* page-colour band behind the clock, so iOS's edge blur has nothing to smear (2.0.3.5) */}
      <div className="clock-band" aria-hidden />

      {/* top bar */}
      <header
        data-part="Top bar"
        className={`${barBase} pt-safe-bar top-0 border-b`}
        style={{
          transform: barsShown ? 'none' : 'translateY(-100%)',
          visibility: barsShown || !barsParked ? 'visible' : 'hidden',
          transition: BAR_TRANSITION,
        }}
        onTransitionEnd={onBarSlid}
        aria-hidden={!barsShown}
      >
        <div className="px-safe relative flex h-12 items-center justify-between">
          <button
            data-part="Back button"
            onClick={onBack}
            className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full text-tint active:opacity-50"
            aria-label="Back to Library"
          >
            <BackIcon size={24} />
          </button>
          {outline.length ? (
            <button
              data-part="Chapter title"
              onClick={() => setChaptersOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={chaptersOpen}
              aria-label={`${chapter ? `${book.title}, ${chapter}` : book.title}. Chapters`}
              className="absolute left-1/2 flex min-w-0 -translate-x-1/2 items-center gap-1 rounded-full px-2 py-1.5 active:opacity-50"
              style={{ maxWidth: TITLE_MAX }}
            >
              <span className="min-w-0 truncate text-[16px] font-semibold">{chapter ?? book.title}</span>
              <ChevronDown
                size={13}
                className="shrink-0 text-muted"
                style={{ transform: chaptersOpen ? 'rotate(180deg)' : 'none', transition: 'transform 300ms var(--ease-ios)' }}
              />
            </button>
          ) : (
            <div
              data-part="Chapter title"
              className="absolute left-1/2 min-w-0 -translate-x-1/2 truncate px-2 text-[16px] font-semibold"
              style={{ maxWidth: TITLE_MAX }}
            >
              {book.title}
            </div>
          )}
          <div className="-mr-2 flex items-center">
            {/* 2.6 Perch (pranjal): beside Clip, who and what is on this page */}
            <button
              data-part="Owl button"
              onClick={() => void openPerch()}
              disabled={!location}
              aria-label="Who and what is on this page"
              title="Perch"
              className="flex h-11 w-9 items-center justify-center rounded-full text-tint active:opacity-50 disabled:opacity-40"
            >
              <PerchIcon size={22} />
            </button>
            {/* 2.0.3: the one way in to Clip. With words selected (or a page highlighted) it clips
                those; otherwise it opens Clip Mode. Pressing it mustn't collapse the selection. */}
            {/* 2.4.5.2: Spread too (ClipModeSpread) */}
            <button
              data-part="Clip button"
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                pageHighlight.block || document.getSelection()?.isCollapsed === false ? void clipSelection() : enterClip(null)
              }
              disabled={!location}
              aria-label="Clip passage"
              title="Clip"
              className="flex h-11 w-9 items-center justify-center rounded-full text-tint active:opacity-50 disabled:opacity-40"
            >
              <ScissorsIcon size={21} />
            </button>
            <button
              data-part="Settings button"
              onClick={() => setSettingsOpen((o) => !o)}
              aria-label="Reading settings"
              aria-expanded={settingsOpen}
              className="flex h-11 w-9 items-center justify-center rounded-full text-tint active:opacity-50"
            >
              <GearIcon
                size={22}
                style={{ transform: settingsOpen ? 'rotate(60deg)' : 'none', transition: 'transform 500ms var(--spring)' }}
              />
            </button>
          </div>
        </div>
      </header>

      {/* bottom bar: 2.5.4.3 (pranjal), only with the Scrubber on; off, a tap brings up the top bar alone */}
      <footer
        ref={footerRef}
        data-part="Bottom bar"
        className={`${barBase} pb-safe bottom-0 border-t`}
        style={{
          transform: footerShown ? 'none' : 'translateY(100%)',
          visibility: footerShown || (showScrubber && !barsParked) ? 'visible' : 'hidden',
          transition: BAR_TRANSITION,
        }}
        onTransitionEnd={onBarSlid}
        aria-hidden={!footerShown}
      >
        <div className="px-safe pt-2 pb-2">
          <div className="relative flex items-center gap-3">
            {/* stays mounted so the canvas host keeps its node; hidden when not scrubbing */}
            <div
              className="scrub-card"
              aria-hidden
              style={{
                display: scrub === null ? 'none' : undefined,
                width: SCRUB_CARD_W,
                left: `clamp(0px, calc(12px + (100% - 24px) * ${fill / 100} - ${SCRUB_CARD_W / 2}px), calc(100% - ${SCRUB_CARD_W}px))`,
              }}
            >
              <div ref={thumbHost} className="scrub-card-page" />
              <div className="mt-1.5 text-center text-[12px] leading-tight font-semibold tabular-nums">
                Page {scrubValue} of {pageCount}
              </div>
              <div className="truncate text-center text-[11px] text-muted">
                {chapterTitleAt(level, scrubValue) ?? `${pageCount ? Math.round((scrubValue / pageCount) * 100) : 0}%`}
              </div>
            </div>
            {showScrubber && (
              <Scrubber
                value={scrubValue}
                max={scrubMax}
                disabled={!location || pageCount < 2}
                onInput={onScrubInput}
                onCommit={commitScrub}
                label={`Page ${scrubValue} of ${pageCount}`}
              />
            )}
          </div>
        </div>
      </footer>

      {backTo && (
        <button
          data-part="Back chip"
          className="back-chip no-callout"
          data-off={scrub !== null || !!clip || !!lookupReq || undefined}
          style={{ bottom: footerShown ? footerH + 10 : 'calc(env(safe-area-inset-bottom) + 16px)' }}
          onClick={goBack}
          aria-label={`Back to page ${backTo.label}`}
        >
          <BackIcon size={15} />
          {backTo.label}
          <HapticSwitch />
        </button>
      )}
      {selection.text && !lookupReq && !clip && !exportRange && (
        <SelectionActions orientation={orientation} lift={barsOpen && showScrubber ? 76 : 0}>
          <LookupPill text={selection.text} onLookup={openLookup} />
        </SelectionActions>
      )}
      <SettingsPanel
        open={settingsOpen}
        settings={settings}
        zoom={location?.zoom ?? 1}
        onTheme={onTheme}
        pendingTheme={pendingTheme}
        onZoom={(dir) => readerRef.current?.zoom(dir)}
        onMode={epub ? undefined : onMode}
        epub={epub}
        onTextSize={onTextSize}
        onTypeface={(typeface) => onSettings({ typeface })}
        onScrubber={(on) => onSettings(spread ? { spreadScrubber: on } : { scrubber: on })}
        onOpenInBrowser={inBrowser && file && !epub ? openInBrowser : undefined}
        onClose={() => setSettingsOpen(false)}
        onClips={() => {
          setSettingsOpen(false);
          setClipsOpen(true);
        }}
      />
      {chaptersOpen && outline.length > 0 && (
        <ChapterMenu
          items={outline}
          page={location?.page ?? 1}
          onClose={() => setChaptersOpen(false)}
          onPick={(n) => {
            setChaptersOpen(false);
            jumpTo(n);
          }}
        />
      )}
      <Suspense fallback={null}>
        {clip && spread && (
          <ClipModeSpread
            reader={readerRef}
            initial={clip.initial}
            onCancel={() => setClip(null)}
            onExport={(r) => {
              setExportFrom('clip');
              setExportRange(r);
            }}
          />
        )}
        {clip && !spread && (
          <ClipMode
            reader={readerRef}
            initial={clip.initial}
            onCancel={() => setClip(null)}
            onExport={(r) => {
              setExportFrom('clip');
              setExportRange(r);
            }}
          />
        )}
        {clipsOpen && (
          <ClipsSheet
            book={book}
            doc={readerRef.current?.getDocument() ?? null}
            onClose={() => setClipsOpen(false)}
            onGo={goToClip}
            stale={staleClip}
            onExport={(r) => {
              setClipsOpen(false);
              setExportFrom('clips');
              setExportRange(r);
            }}
          />
        )}
        {exportRange && (readerRef.current?.getDocument() || readerRef.current?.passage) && (
          <ExportSheet
            book={book}
            range={exportRange}
            doc={readerRef.current.getDocument()}
            passage={readerRef.current.passage}
            theme={settings.theme}
            onClose={() => setExportRange(null)}
            onSave={exportFrom === 'clips' ? undefined : saveClipRange}
          />
        )}
      </Suspense>
      <LookupDrawer
        request={lookupReq}
        orientation={orientation}
        onClose={closeLookup}
        pageTerms={pageTerms}
        perch={perch}
        onJump={(n) => {
          closeLookup();
          jumpTo(n);
        }}
      />
    </div>
  );
}

// Slide on the compositor; flip visibility only after sliding out so a hidden bar
// isn't composited on every frame of scrolling underneath it.
/** Centred on the screen like an iOS navigation title, clear of the buttons on either side. */
// 2.6: the three buttons on the right (Owl, Clip, Settings) are 108 px
const TITLE_MAX = 'calc(100vw - 2 * (max(16px, env(safe-area-inset-right)) + 108px))';

// 2.0.4.1: the hide is the show in reverse direction, same curve and duration, sliding exactly its
// own height. 2.0.4.11: transform is the only thing that transitions. The bars used to also run a
// delayed `visibility` transition while hiding (and none while showing); WebKit then animates the
// slide on the main thread instead of the compositor, so the text was repainted at whole pixels
// each frame and slid apart from its background. Visibility now flips on transitionend instead,
// so a parked bar still isn't composited while the book scrolls underneath.
const BAR_TRANSITION = 'transform 380ms var(--ease-ios)';

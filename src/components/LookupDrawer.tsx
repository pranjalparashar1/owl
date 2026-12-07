import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { Orientation, PageEntity, PerchRecord } from '../types';
import type { RecapBeat } from '../features/perch/recap';
import {
  lookup,
  lookupInContext,
  normalizeQuery,
  OfflineError,
  rankCandidates,
  ServiceError,
  type LookupResponse,
} from '../services/wikipedia';
import LookupCard, { WebSearch } from './LookupCard';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { BackIcon, CloseIcon, PlusIcon, SearchIcon } from './icons';

// 2.6 Perch: its views load with the first Owl button tap, never with a plain lookup
const PerchList = lazy(() => import('../features/perch/PerchList'));
const InThisBook = lazy(() => import('../features/perch/InThisBook'));

export interface LookupRequest {
  query: string;
  id: number; // bump to re-run the same query
  /** 2.6: opened from the Owl button: the page's names first (Perch), lookups pushed on top */
  perch?: boolean;
}

/** 2.6 Perch, from the reader: the names on the page and, as it's read, the whole book's index. */
export interface PerchState {
  /** 2.6.1: the chapter being read (its title), null without chapters (then: the pages around) */
  chapter: string | null;
  /** the first page read (the chapter's start), for tests and the next tap */
  from: number;
  /** null while the chapter is read */
  entities: PageEntity[] | null;
  /** 2.7.6.3: the chapter's moments before this page ("So far"), null while read */
  recap: RecapBeat[] | null;
  record: PerchRecord | null;
  /** the book's title and author: they rank a Perch lookup too */
  book: string[];
}

interface Props {
  request: LookupRequest | null;
  orientation: Orientation;
  onClose: () => void;
  /** Capitalised terms near the selection on its page: one-tap chips, and they rank candidates. */
  pageTerms?: string[];
  perch?: PerchState | null;
  /** 2.6: a page pill in "In this book": close and go there */
  onJump?: (page: number) => void;
}

// `terms` (2.6): the names that rank its candidates (a Perch lookup: the page's other names)
type View =
  | { status: 'perch'; query: ''; terms?: undefined; kind?: undefined }
  | { status: 'loading'; query: string; terms?: string[]; kind?: string }
  | { status: 'done'; query: string; exactTitle?: boolean; response: LookupResponse; terms?: string[]; kind?: string }
  | {
      status: 'error';
      query: string;
      exactTitle?: boolean;
      message: string;
      detail?: string;
      offline?: boolean;
      terms?: string[];
      kind?: string;
    };

// `kind` (2.6.1): what Perch says the name is, so an article on something else gives way to choices
type RunOpts = { exactTitle?: boolean; push?: boolean; retry?: boolean; refresh?: boolean; terms?: string[]; kind?: string };

const ANIM_MS = 380;
const SWIPE_CLOSE_PX = 90;
const FLICK_MS = 160; // how far a release "throws" the sheet, in ms of current velocity

/**
 * Side-sheet in landscape (book stays visible on the left), bottom-sheet in portrait.
 * Takes a plain query request, so any source can drive it.
 */
export default function LookupDrawer({ request, orientation, onClose, pageTerms, perch, onJump }: Props) {
  const open = request !== null;
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const [input, setInput] = useState('');
  const [stack, setStack] = useState<View[]>([]);
  const [detent, setDetent] = useState<'half' | 'full'>('half');
  const runId = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const landscape = orientation === 'landscape';
  const detentRef = useRef(detent);
  detentRef.current = detent;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const current = stack[stack.length - 1];
  // the names near the selection put the right sense of "Epping" first (they can arrive after the result)
  const contextTerms = pageTerms ?? [];

  // mount → next frame slide in; close → slide out → unmount
  useEffect(() => {
    if (open) {
      setMounted(true);
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(r);
    }
    setShown(false);
    const t = window.setTimeout(() => {
      setMounted(false);
      setStack([]);
      setDetent('half');
    }, ANIM_MS);
    return () => window.clearTimeout(t);
  }, [open]);

  async function run(query: string, opts: RunOpts = {}) {
    const id = ++runId.current;
    const top = opts.push || opts.retry || opts.refresh ? stack[stack.length - 1] : undefined;
    const terms = opts.terms ?? top?.terms;
    // a picked choice is a title, not a name to check again
    const kind = opts.exactTitle ? undefined : (opts.kind ?? (opts.retry || opts.refresh ? top?.kind : undefined));
    const loading: View = { status: 'loading', query, terms, kind };
    setStack((s) => (opts.push ? [...s, loading] : opts.retry || opts.refresh ? [...s.slice(0, -1), loading] : [loading]));
    let next: View;
    try {
      // no book context here: a title like "The Gathering Storm" poisons the search. The page's own
      // terms rank the candidates instead (below), and the context stays a one-tap chip.
      const response =
        kind && !opts.refresh
          ? await lookupInContext(query, kind, terms ?? [])
          : await lookup(query, { exactTitle: opts.exactTitle, refresh: opts.refresh });
      next = { status: 'done', query, exactTitle: opts.exactTitle, response, terms, kind };
    } catch (e) {
      next = {
        status: 'error',
        query,
        exactTitle: opts.exactTitle,
        terms,
        kind,
        ...(e instanceof OfflineError
          ? { message: "You're offline, and this hasn't been looked up before.", offline: true }
          : e instanceof ServiceError
            ? {
                message: e.message,
                detail: e.reason === 'timeout' ? 'Check your connection and try again.' : 'Give it a moment and try again.',
              }
            : { message: 'Lookup failed. Please try again.' }),
      };
    }
    if (id !== runId.current) return;
    setStack((s) => [...s.slice(0, -1), next]);
    scrollRef.current?.scrollTo({ top: 0 });
  }

  useEffect(() => {
    if (!request) return;
    if (request.perch) {
      runId.current++;
      setInput('');
      setStack([{ status: 'perch', query: '' }]);
      return;
    }
    setInput(normalizeQuery(request.query) || request.query);
    run(request.query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // ---- drag: portrait = up to full screen / down to half / down to close; landscape = swipe right to close
  useEffect(() => {
    const sheet = sheetRef.current;
    const header = headerRef.current;
    const content = scrollRef.current;
    if (!mounted || !sheet || !header || !content) return;

    let start: { x: number; y: number; t: number; base: number; fromHeader: boolean } | null = null;
    let dragging = false;
    let last = { y: 0, t: 0, v: 0 };

    const halfOffset = () => Math.max(0, sheet.offsetHeight - window.innerHeight * 0.5);
    const currentBase = () => (landscape ? 0 : detentRef.current === 'full' ? 0 : halfOffset());

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY, t: e.timeStamp, base: currentBase(), fromHeader: header.contains(e.target as Node) };
      dragging = false;
      last = { y: landscape ? t.clientX : t.clientY, t: e.timeStamp, v: 0 };
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      const t = e.touches[0];
      const d = landscape ? t.clientX - start.x : t.clientY - start.y;
      const cross = landscape ? t.clientY - start.y : t.clientX - start.x;
      if (!dragging) {
        // A finger tap drifts a few px; a 6px threshold turned taps on a meaning into tiny
        // drags (preventDefault cancels the click). Require a clear, mostly-vertical move.
        if (Math.abs(d) < 12) {
          if (Math.abs(cross) >= 12) start = null;
          return;
        }
        if (Math.abs(cross) * 1.5 > Math.abs(d)) return (start = null);
        if (landscape) {
          if (!start.fromHeader || d < 0) return (start = null);
        } else if (!start.fromHeader) {
          const atTop = content.scrollTop <= 0;
          // At the half detent the content can't scroll yet: dragging up expands the sheet
          // (like iOS sheets). At full height, only pull down from the very top.
          const expandFromHalf = detentRef.current === 'half';
          if (!(expandFromHalf || (atTop && d > 0))) return (start = null);
        }
        dragging = true;
        sheet.style.transition = 'none';
      }
      e.preventDefault();
      const pos = landscape ? t.clientX : t.clientY;
      const dt = Math.max(1, e.timeStamp - last.t);
      last = { y: pos, t: e.timeStamp, v: (pos - last.y) / dt };
      let off = start.base + d;
      if (off < 0) off = off / 4; // rubber-band past full height
      sheet.style.transform = landscape ? `translateX(${Math.max(0, off)}px)` : `translateY(${off}px)`;
    };
    const onEnd = () => {
      if (!start) return;
      const s = start;
      start = null;
      if (!dragging) return;
      dragging = false;
      const rect = sheet.getBoundingClientRect();
      const off = landscape ? rect.left - (window.innerWidth - rect.width) : rect.top - (window.innerHeight - rect.height);
      const projected = off + last.v * FLICK_MS;
      sheet.style.transition = '';
      sheet.style.transform = '';
      if (landscape) {
        if (projected > SWIPE_CLOSE_PX) onCloseRef.current();
        return;
      }
      const half = halfOffset();
      const fromHalf = s.base > 0;
      // a flick steps one detent at a time: full -> half, half -> closed
      if (fromHalf && (projected > half + SWIPE_CLOSE_PX || (projected > half + 40 && last.v > 0.5))) onCloseRef.current();
      else setDetent(projected < half / 2 ? 'full' : 'half');
    };

    sheet.addEventListener('touchstart', onStart, { passive: true });
    sheet.addEventListener('touchmove', onMove, { passive: false });
    sheet.addEventListener('touchend', onEnd);
    sheet.addEventListener('touchcancel', onEnd);
    return () => {
      sheet.removeEventListener('touchstart', onStart);
      sheet.removeEventListener('touchmove', onMove);
      sheet.removeEventListener('touchend', onEnd);
      sheet.removeEventListener('touchcancel', onEnd);
    };
  }, [mounted, landscape]);

  useFocusTrap(sheetRef, mounted && open);

  if (!mounted) return null;

  // Portrait: the sheet is full height and sits translated down to a half-screen detent.
  // Moving it is a pure GPU transform (no height/layout animation).
  const transform = !shown
    ? landscape
      ? 'translateX(105%)'
      : 'translateY(105%)'
    : landscape || detent === 'full'
      ? 'none'
      : 'translateY(calc(100% - 50dvh))';

  const sheetStyle: React.CSSProperties = landscape
    ? {
        top: 0,
        right: 0,
        bottom: 0,
        width: '40vw',
        minWidth: 300,
        maxWidth: 420,
        height: '100dvh',
        paddingTop: 'env(safe-area-inset-top)',
        paddingRight: 'env(safe-area-inset-right)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }
    : { left: 0, right: 0, bottom: 0, height: 'calc(100dvh - env(safe-area-inset-top) - 12px)' };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    // 2.6: a search from the Perch list goes on top of it, so Back returns to the list
    if (q) run(q, { push: stack[0]?.status === 'perch' });
    (document.activeElement as HTMLElement | null)?.blur();
  };

  // one-tap refinements: the names near the selection on its page
  const chips: string[] = [];
  if (current && input.trim()) {
    for (const t of pageTerms ?? []) {
      const l = t.trim().toLowerCase();
      if (l && !input.toLowerCase().includes(l) && !chips.some((c) => c.toLowerCase() === l)) chips.push(t.trim());
    }
  }
  const addChip = (t: string) => {
    const q = `${input.trim()} ${t}`;
    setInput(q);
    run(q);
  };

  return (
    <div className="fixed inset-0 z-50" aria-hidden={!open} inert={!open}>
      <div
        data-part="Scrim"
        className="absolute inset-0 bg-black transition-opacity"
        style={{ opacity: shown ? (landscape ? 0.18 : 0.3) : 0, transitionDuration: `${ANIM_MS}ms` }}
        onClick={onClose}
      />
      <section
        data-part="Lookup drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Lookup"
        className={`absolute flex flex-col overflow-hidden bg-surface text-fg shadow-[0_0_40px_rgb(0_0_0/0.3)] ${
          landscape ? 'border-l border-line' : 'rounded-t-sheet'
        }`}
        ref={sheetRef}
        style={{
          ...sheetStyle,
          transform,
          transition: `transform ${ANIM_MS}ms var(--ease-ios)`,
          willChange: 'transform',
        }}
      >
        <div ref={headerRef} className="shrink-0 touch-none">
          {!landscape && (
            <button
              data-part="Drawer grabber"
              type="button"
              onClick={() => setDetent((d) => (d === 'half' ? 'full' : 'half'))}
              className="flex w-full justify-center pt-2 pb-1"
              aria-label={detent === 'half' ? 'Expand lookup' : 'Shrink lookup'}
            >
              <span className="h-1.5 w-10 rounded-full bg-fill-strong" />
            </button>
          )}
          <div className={`flex items-center gap-2 px-3 ${landscape ? 'pt-3' : 'pt-1'} pb-2`}>
            {stack.length > 1 && (
              <button
                data-part="Lookup back button"
                onClick={() => {
                  runId.current++;
                  const prev = stack[stack.length - 2];
                  if (prev?.status === 'perch') setInput('');
                  setStack((s) => s.slice(0, -1));
                }}
                className="rounded-full p-2 text-muted active:bg-fill"
                aria-label="Back to results"
              >
                <BackIcon size={20} />
              </button>
            )}
            <form onSubmit={submit} className="relative min-w-0 flex-1" role="search">
              <SearchIcon size={17} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg/70" />
              <input
                data-part="Search bar"
                ref={inputRef}
                type="search"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                enterKeyHint="search"
                autoCapitalize="words"
                autoCorrect="off"
                spellCheck={false}
                placeholder="Search Wikipedia"
                aria-label="Search Wikipedia"
                className="lookup-search h-10 w-full rounded-full bg-fill pr-9 pl-9 text-[16px] outline-none placeholder:text-muted"
              />
              {input && (
                <button
                  data-part="Search bar"
                  type="button"
                  onClick={() => {
                    setInput('');
                    inputRef.current?.focus();
                  }}
                  className="absolute top-1/2 right-1.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted active:bg-fill-strong"
                  aria-label="Clear search"
                >
                  <CloseIcon size={15} strokeWidth={2.6} />
                </button>
              )}
            </form>
            <button
              data-part="Lookup close button"
              onClick={onClose}
              className="rounded-full bg-fill p-2 text-fg active:bg-fill-strong"
              aria-label="Close lookup"
            >
              <CloseIcon size={18} />
            </button>
          </div>
          {chips.length > 0 && (
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto px-3 pb-2" role="group" aria-label="Add context">
              {chips.map((c) => (
                <button
                  data-part="Context chips"
                  key={c}
                  type="button"
                  onClick={() => addChip(c)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-fill px-2.5 py-1 text-[13px] font-medium active:bg-fill-strong"
                  aria-label={`Add ${c} to the search`}
                >
                  <PlusIcon size={13} strokeWidth={2.8} className="text-accent" />
                  {c}
                </button>
              ))}
            </div>
          )}
        </div>

        <div ref={scrollRef} className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${landscape ? '' : 'pb-safe'}`}>
          {current?.status === 'loading' && <LookupSkeleton compact={!landscape} />}
          {current?.status === 'error' && (
            <div className="px-5 py-8 text-center">
              <p className="text-[15px] font-medium">{current.message}</p>
              {current.detail && <p className="mt-1 text-[13px] text-muted">{current.detail}</p>}
              <button
                data-part="Retry button"
                onClick={() => run(current.query, { exactTitle: current.exactTitle, retry: true })}
                className="mt-4 rounded-full bg-cta px-4 py-2 text-[14px] font-semibold text-cta-fg"
              >
                Retry
              </button>
              {!current.offline && (
                <div className="mt-6 -mx-5">
                  <WebSearch query={current.query} />
                </div>
              )}
            </div>
          )}
          {current?.status === 'perch' && perch && (
            <Suspense fallback={null}>
              <PerchList
                entities={perch.entities}
                recap={perch.recap}
                chapter={perch.chapter}
                onJump={(p) => onJump?.(p)}
                onPick={(e) => {
                  setInput(e.label);
                  // the chapter's other names and the book's title and author rank the right sense first
                  const terms = [...(perch.entities ?? []).map((x) => x.label).filter((l) => l !== e.label), ...perch.book];
                  run(e.label, { push: true, terms, kind: e.kind });
                }}
              />
            </Suspense>
          )}
          {current && current.status !== 'perch' && perch?.record && (
            <Suspense fallback={null}>
              <InThisBook key={current.query} record={perch.record} query={current.query} onJump={(p) => onJump?.(p)} />
            </Suspense>
          )}
          {current?.status === 'done' && (
            <LookupCard
              result={rankCandidates(current.response.result, current.terms ?? contextTerms)}
              fromCache={current.response.fromCache}
              compact={!landscape}
              onMapOpen={() => setDetent('full')}
              onRefresh={() => run(current.query, { exactTitle: current.exactTitle, refresh: true })}
              onPickCandidate={(title) => {
                setInput(title);
                run(title, { exactTitle: true, push: true });
              }}
            />
          )}
        </div>
      </section>
    </div>
  );
}

function LookupSkeleton({ compact }: { compact: boolean }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className={`skeleton rounded-none ${compact ? 'h-[150px]' : 'h-[200px]'}`} />
      <div className="space-y-3 px-5 pt-4">
        <div className="skeleton h-6 w-2/3" />
        <div className="skeleton h-4 w-1/2" />
        <div className="skeleton mt-4 h-4 w-full" />
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-4/5" />
      </div>
    </div>
  );
}

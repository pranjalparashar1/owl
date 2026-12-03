/**
 * 2.4.5 Clip Mode in Spread. The clip is kept as two places in the typeset book (Pos), so it
 * stays on the same words through page turns, relayouts and sections coming and going, and it's
 * saved in the PDF's own coordinates (page + fraction), like a Classic clip: the Clips sheet,
 * Export and Classic all read it the same way.
 *
 * - The clip is painted on the words themselves (CSS Custom Highlight, `::highlight(owl-clip)`).
 * - Tap a paragraph to clip it; tap another (on this page or after a swipe) to stretch to it.
 * - Two handles, iOS-style, sit on the clip's first and last word; drag them word by word. Held
 *   at the screen's edge, a handle turns the page and goes on there.
 * - When an end is on another page, a chip at the edge says where; tap it to go there.
 * - Swipes still turn pages; taps never do (they pick paragraphs).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReaderHandle } from '../../components/readerTypes';
import type { ClipRange } from '../../types';
import { ClipToolbar } from './ClipMode';
import { MAX_CLIP_PAGES, lineBounds } from './layout';
import {
  cmp,
  edgeRect,
  endShownIn,
  flows,
  paragraphOf,
  rangesOf,
  screenRange,
  startShownIn,
  toPdf,
  wordPosAt,
  type Pos,
} from './spreadText';

interface Props {
  reader: React.RefObject<ReaderHandle | null>;
  /** Start from this range (PDF coordinates: Export's Adjust), or from the page on screen when null. */
  initial: ClipRange | null;
  onCancel: () => void;
  onExport: (range: ClipRange) => void;
  onSave: (range: ClipRange) => Promise<void>;
}
/** A handle's word box, relative to its section's text column. */
interface End {
  flow: HTMLElement;
  x: number;
  y: number;
  w: number;
  h: number;
}
const live = (e: End | null): DOMRect | null => {
  if (!e || !e.flow.isConnected) return null;
  const f = e.flow.getBoundingClientRect();
  return new DOMRect(f.left + e.x, f.top + e.y, e.w, e.h);
};
interface Span {
  start: Pos;
  end: Pos;
}

/** A handle held this close to the screen's edge turns the page after EDGE_MS, then every EDGE_AGAIN_MS. */
const EDGE = 30;
const EDGE_MS = 450;
const EDGE_AGAIN_MS = 800;

const HL = 'owl-clip';
type Highlights = { set(name: string, h: unknown): void; delete(name: string): void };
const highlights = (): Highlights | null =>
  (globalThis as unknown as { CSS?: { highlights?: Highlights } }).CSS?.highlights ?? null;
const HighlightCtor = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

export default function ClipModeSpread({ reader, initial, onCancel, onExport, onSave }: Props) {
  const [span, setSpan] = useState<Span | null>(null);
  const spanRef = useRef(span);
  spanRef.current = span;
  /** The opening guess (the page on screen) is replaced by the first tapped paragraph, not stretched. */
  const provisional = useRef(!initial);
  const startRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const chipStart = useRef<HTMLButtonElement>(null);
  const chipEnd = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ which: 'start' | 'end'; dx: number; dy: number; x: number; y: number } | null>(null);
  const bridge = () => reader.current?.spreadClip;

  // ---- the first clip: Export's range, or the page on screen
  useEffect(() => {
    let alive = true;
    let raf = 0;
    let tries = 0;
    const init = async () => {
      const b = bridge();
      if (initial && b) {
        const [s, e] = await Promise.all([b.fromPdf(initial.start), b.fromPdf(initial.end)]);
        if (!alive) return;
        setSpan(cmp(s, e) < 0 ? { start: s, end: e } : { start: s, end: { ...s, c: s.c + 1 } });
        return;
      }
      const r = screenRange();
      if (r) return setSpan(r);
      if (tries++ < 120) raf = requestAnimationFrame(init);
    };
    raf = requestAnimationFrame(() => void init());
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
    // once, on entering
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- no text selection while clipping (the handles do that job); the view says it's clipping
  useEffect(() => {
    const view = document.querySelector('.sp-view');
    const noSelect = (e: Event) => {
      if (view?.contains(e.target as Node)) e.preventDefault();
    };
    document.getSelection()?.removeAllRanges();
    document.addEventListener('selectstart', noSelect);
    view?.addEventListener('contextmenu', noSelect);
    return () => {
      document.removeEventListener('selectstart', noSelect);
      view?.removeEventListener('contextmenu', noSelect);
    };
  }, []);

  // ---- the paint: one DOM range per laid-out section, rebuilt when the clip or the pages change
  const ranges = useRef<Range[]>([]);
  const ends = useRef<{ a: End | null; z: End | null }>({ a: null, z: null });
  const dirty = useRef(true);
  useEffect(() => {
    dirty.current = true;
  }, [span]);
  useEffect(() => {
    const track = document.querySelector('.sp-track');
    if (!track) return;
    const mo = new MutationObserver(() => (dirty.current = true));
    mo.observe(track, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, []);
  const repaint = useCallback(() => {
    dirty.current = false;
    const s = spanRef.current;
    for (const f of document.querySelectorAll<HTMLElement>('.sp-fig[data-clip]')) delete f.dataset.clip;
    ranges.current = s ? rangesOf(s.start, s.end) : [];
    for (const r of ranges.current)
      for (const f of r.cloneContents().querySelectorAll<HTMLElement>('figure[data-p]')) {
        const live = document.querySelector<HTMLElement>(
          `.sp-track figure[data-p="${f.dataset.p}"][data-b="${f.dataset.b}"][data-c="${f.dataset.c}"]`,
        );
        if (live) live.dataset.clip = '';
      }
    const hl = highlights();
    if (hl && HighlightCtor) hl.set(HL, new HighlightCtor(...ranges.current));
    // the handles' words, kept relative to their section (which moves as pages turn)
    const rs = ranges.current;
    const all = flows();
    const at = (r: Range | undefined, which: 'start' | 'end', shown: (f: HTMLElement, k: number) => boolean): End | null => {
      if (!r || !s) return null;
      const k = all.findIndex((f) => f.contains(which === 'start' ? r.startContainer : r.endContainer));
      if (k < 0 || !shown(all[k], k)) return null;
      const box = edgeRect(r, which);
      if (!box) return null;
      const f = all[k].getBoundingClientRect();
      return { flow: all[k], x: box.left - f.left, y: box.top - f.top, w: box.width, h: box.height };
    };
    ends.current = {
      a: at(rs[0], 'start', (f) => !!s && startShownIn(f, s.start)),
      z: at(rs[rs.length - 1], 'end', (f, k) => !!s && endShownIn(f, all[k + 1], s.end)),
    };
  }, []);
  useEffect(
    () => () => {
      highlights()?.delete(HL);
      for (const f of document.querySelectorAll<HTMLElement>('.sp-fig[data-clip]')) delete f.dataset.clip;
    },
    [],
  );

  // ---- per frame (Clip Mode only): handles on the clip's first and last word, chips for ends off screen
  useEffect(() => {
    let raf = 0;
    let here: { at: number; start: Pos } | null = null;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (dirty.current) repaint();
      const s = spanRef.current;
      const vw = innerWidth;
      const a = live(ends.current.a);
      const z = live(ends.current.z);
      const on = (r: DOMRect | null) => !!r && r.right > 0 && r.left < vw;
      knob(startRef.current, on(a) ? a : null, 'start');
      knob(endRef.current, on(z) ? z : null, 'end');
      // where an end that isn't on screen is: before this page (left) or after it (right)
      const side = (r: DOMRect | null, p: Pos | undefined): 'l' | 'r' | '' => {
        if (on(r) || !p) return '';
        if (r) return r.right <= 0 ? 'l' : 'r';
        const now = performance.now();
        if (!here || now - here.at > 250) {
          const sr = screenRange();
          here = sr ? { at: now, start: sr.start } : null;
        }
        return here && cmp(p, here.start) < 0 ? 'l' : 'r';
      };
      const sa = s ? side(a, s.start) : '';
      const sz = s ? side(z, s.end) : '';
      // the whole clip on one side: one chip, for its nearer end
      chip(chipStart.current, sa === 'l' && sz === 'l' ? '' : sa);
      chip(chipEnd.current, sa === 'r' && sz === 'r' ? '' : sz);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [repaint]);

  // ---- tap a paragraph: clip it, or stretch the clip to it
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest('.sp-track') || drag.current) return;
      const para = paragraphOf(t);
      if (!para) return;
      const cur = spanRef.current;
      let next: Span = para;
      if (cur && !provisional.current) {
        const inside = cmp(para.start, cur.start) >= 0 && cmp(para.end, cur.end) <= 0;
        if (!inside) {
          const start = cmp(para.start, cur.start) < 0 ? para.start : cur.start;
          const end = cmp(para.end, cur.end) > 0 ? para.end : cur.end;
          // within the page limit, or start over here
          if (end.page - start.page < MAX_CLIP_PAGES) next = { start, end };
        }
      }
      provisional.current = false;
      setSpan(next);
    };
    window.addEventListener('click', onClick, { passive: true });
    return () => window.removeEventListener('click', onClick);
  }, []);

  // ---- dragging a handle: word by word; held at the edge, the page turns under it
  const edgeTimer = useRef(0);
  const clearEdge = () => {
    window.clearTimeout(edgeTimer.current);
    edgeTimer.current = 0;
  };
  useEffect(() => clearEdge, []);
  const moveTo = (which: 'start' | 'end', x: number, y: number) => {
    const s = spanRef.current;
    if (!s) return;
    const p = wordPosAt(Math.min(innerWidth - 2, Math.max(2, x)), y, which);
    if (!p) return;
    const next = which === 'start' ? { start: p, end: s.end } : { start: s.start, end: p };
    // handles can't cross, and a clip spans at most MAX_CLIP_PAGES PDF pages
    if (cmp(next.start, next.end) >= 0 || next.end.page - next.start.page >= MAX_CLIP_PAGES) return;
    if (cmp(next.start, s.start) || cmp(next.end, s.end)) setSpan(next);
  };
  const atEdge = () => {
    const d = drag.current;
    if (!d) return clearEdge();
    const dir = d.x < EDGE ? -1 : d.x > innerWidth - EDGE ? 1 : 0;
    if (!dir) return clearEdge();
    if (edgeTimer.current) return;
    const fire = (ms: number) => {
      edgeTimer.current = window.setTimeout(() => {
        const dd = drag.current;
        if (!dd) return clearEdge();
        bridge()?.turn(dir as 1 | -1);
        // once the new page is in, the handle goes on from the matching edge of it
        window.setTimeout(() => {
          const d2 = drag.current;
          if (d2) moveTo(d2.which, dir > 0 ? 40 : innerWidth - 40, d2.y + d2.dy);
        }, 420);
        fire(EDGE_AGAIN_MS);
      }, ms);
    };
    fire(EDGE_MS);
  };
  const onDown = (which: 'start' | 'end') => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const r = live(which === 'start' ? ends.current.a : ends.current.z);
    // the word the handle is on, relative to the finger: drags move that point, not the finger's
    const px = r ? (which === 'start' ? r.left + 1 : r.right - 1) : e.clientX;
    const py = r ? r.top + r.height / 2 : e.clientY;
    drag.current = { which, dx: px - e.clientX, dy: py - e.clientY, x: e.clientX, y: e.clientY };
    provisional.current = false;
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    d.x = e.clientX;
    d.y = e.clientY;
    moveTo(d.which, e.clientX + d.dx, e.clientY + d.dy);
    atEdge();
  };
  const onUp = () => {
    clearEdge();
    // the click that follows a drag mustn't pick a paragraph
    window.setTimeout(() => (drag.current = null), 0);
  };

  // ---- the clip in the PDF's coordinates, for the toolbar's label, Save and Export
  const b = bridge();
  const pdf = span && b ? toPdf(b, span.start, span.end) : null;
  const lines = async (r: ClipRange) => {
    const doc = reader.current?.getDocument();
    return doc ? lineBounds(doc, r).catch(() => r) : r;
  };
  const jump = (which: 'start' | 'end') => {
    if (!pdf) return;
    const p = which === 'start' ? pdf.start : pdf.end;
    reader.current?.goToPage(p.page, p.y);
  };

  const handle = (which: 'start' | 'end') => (
    <div ref={which === 'start' ? startRef : endRef} className="spc-handle" data-handle={which} hidden>
      <div className="spc-caret" />
      <button
        data-part="Clip handles"
        type="button"
        className="spc-knob"
        aria-label={which === 'start' ? 'Clip start' : 'Clip end'}
        onPointerDown={onDown(which)}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <i />
      </button>
    </div>
  );
  const edgeChip = (which: 'start' | 'end') => (
    <button
      ref={which === 'start' ? chipStart : chipEnd}
      data-part="Clip edge chip"
      type="button"
      className="spc-chip"
      data-which={which}
      hidden
      onClick={() => jump(which)}
      aria-label={`Go to the clip's ${which}`}
    >
      p. {(which === 'start' ? pdf?.start.page : pdf?.end.page) ?? ''}
    </button>
  );

  return (
    <>
      <div className="pointer-events-none fixed inset-0 z-[36]">
        <div className="pointer-events-auto">
          {handle('start')}
          {handle('end')}
          {edgeChip('start')}
          {edgeChip('end')}
        </div>
      </div>
      <ClipToolbar
        range={pdf}
        onCancel={onCancel}
        onSave={async (r) => onSave(await lines(r))}
        onExport={(r) => void lines(r).then(onExport)}
      />
    </>
  );
}

/** Puts a handle on its word's box (hidden when there's none on screen). */
function knob(el: HTMLDivElement | null, r: DOMRect | null, which: 'start' | 'end') {
  if (!el) return;
  if (!r) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const x = which === 'start' ? r.left : r.right;
  el.style.transform = `translate(${x}px, ${r.top}px)`;
  el.style.height = `${r.height}px`;
}
function chip(el: HTMLButtonElement | null, side: 'l' | 'r' | '') {
  if (!el) return;
  el.hidden = !side;
  if (side) el.dataset.side = side;
}

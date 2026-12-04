/**
 * 2.4.5.2 Clip Mode in Spread, without leaving it: Classic's Clip Mode (the tinted band, the ▲ ▼
 * knobs, tap a paragraph, the toolbar) drawn over Spread's own pages. The band moves a whole
 * paragraph (or heading, or figure) at a time, never a word (2.4.5's word highlight was too fragile
 * on reflowed text, pranjal), and every paragraph knows its exact top and foot on the PDF page
 * (spreadText.ts), so Save and Export cut the clip from the real PDF behind the band.
 *
 * - Opens on the page on screen; a tap on a paragraph clips it, a tap on another (on this page or
 *   after a swipe) stretches the band to it, as in Classic.
 * - Drag ▲ or ▼ over the page: it snaps to the paragraph under the finger. Held past the top or
 *   foot of the page, it turns the page back or on, and takes in that page.
 * - An end on another page parks its knob at the page's edge with "‹ p. N"; tap it to go there.
 * - Swipes still turn the page; taps never do while clipping.
 */
import { useEffect, useRef, useState } from 'react';
import type { ReaderHandle } from '../../components/readerTypes';
import type { ClipRange } from '../../types';
import { ClipToolbar } from './ClipMode';
import { MAX_CLIP_PAGES } from './layout';
import {
  cmp,
  inside,
  join,
  screenUnits,
  spanOfClip,
  toClip,
  unitOf,
  units,
  visibleColumn,
  type Span,
  type Unit,
} from './spreadText';

interface Props {
  reader: React.RefObject<ReaderHandle | null>;
  /** Start from this range (PDF coordinates: Export's Adjust), or from the page on screen when null. */
  initial: ClipRange | null;
  onCancel: () => void;
  onExport: (range: ClipRange) => void;
  onSave: (range: ClipRange) => Promise<void>;
}

/** A knob held this far past the page's top or foot turns the page after HOLD_MS, then every AGAIN_MS. */
const PAST = 6;
const HOLD_MS = 450;
const AGAIN_MS = 800;

const tooLong = (s: Span) => s.z.page - s.a.page >= MAX_CLIP_PAGES;

export default function ClipModeSpread({ reader, initial, onCancel, onExport, onSave }: Props) {
  const [span, setSpan] = useState<Span | null>(null);
  const spanRef = useRef(span);
  spanRef.current = span;
  /** The opening guess (the page on screen) is replaced by the first tapped paragraph, not stretched. */
  const provisional = useRef(!initial);
  const tintRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ which: 'start' | 'end'; y: number; moved: boolean } | null>(null);
  const bridge = () => reader.current?.spreadClip ?? null;

  // ---- the first band: Export's range, or the page on screen
  useEffect(() => {
    let raf = 0;
    let tries = 0;
    const init = () => {
      const b = bridge();
      const seen = b ? screenUnits(b) : [];
      if (!b || !seen.length) {
        if (tries++ < 120) raf = requestAnimationFrame(init);
        return;
      }
      const fromExport = initial && spanOfClip(initial, b);
      setSpan(fromExport || join(seen[0], seen[seen.length - 1]));
    };
    raf = requestAnimationFrame(init);
    return () => cancelAnimationFrame(raf);
    // once, on entering
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- no text selection or Look up while clipping: a press is a tap or a knob
  useEffect(() => {
    const view = document.querySelector('.sp-view');
    const no = (e: Event) => view?.contains(e.target as Node) && e.preventDefault();
    document.getSelection()?.removeAllRanges();
    document.addEventListener('selectstart', no);
    view?.addEventListener('contextmenu', no);
    return () => {
      document.removeEventListener('selectstart', no);
      view?.removeEventListener('contextmenu', no);
    };
  }, []);

  // ---- where the clipped paragraphs are laid out: boxes kept relative to their section's column
  // (which moves as pages turn), measured again when the band or the pages change
  type Box = { flow: HTMLElement; top: number; bottom: number; left: number; right: number; isA: boolean; isZ: boolean };
  const boxes = useRef<Box[]>([]);
  const dirty = useRef(true);
  useEffect(() => {
    dirty.current = true;
  }, [span]);
  useEffect(() => {
    const track = document.querySelector('.sp-track');
    if (!track) return;
    const mo = new MutationObserver(() => (dirty.current = true));
    mo.observe(track, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  const measure = () => {
    dirty.current = false;
    const s = spanRef.current;
    const b = bridge();
    const out: Box[] = [];
    if (s && b)
      for (const u of units(b)) {
        if (!inside(u, s)) continue;
        // the clip's own first and last paragraph (not one cut off at a section's edge)
        const first = cmp(u.start, s.start) === 0;
        const last = cmp(u.end, s.end) === 0;
        u.els.forEach((el, k) => {
          const flow = el.closest<HTMLElement>('.sp-flow');
          if (!flow) return;
          const f = flow.getBoundingClientRect();
          const rs = [...el.getClientRects()].filter((r) => r.width > 0);
          rs.forEach((r, i) =>
            out.push({
              flow,
              top: r.top - f.top,
              bottom: r.bottom - f.top,
              left: r.left - f.left,
              right: r.right - f.left,
              isA: first && k === 0 && i === 0,
              isZ: last && k === u.els.length - 1 && i === rs.length - 1,
            }),
          );
        });
      }
    boxes.current = out;
  };

  // ---- per frame (Clip Mode only): the band over what's clipped on this page, knobs on its ends
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (dirty.current) measure();
      const s = spanRef.current;
      const col = visibleColumn();
      const tint = tintRef.current;
      if (!col) {
        if (tint) tint.hidden = true;
        return;
      }
      const vw = innerWidth;
      const fr = col.flow.getBoundingClientRect();
      const live = (x: Box) => {
        const f = x.flow === col.flow ? fr : x.flow.getBoundingClientRect();
        return { top: f.top + x.top, bottom: f.top + x.bottom, left: f.left + x.left, right: f.left + x.right };
      };
      // only the section on screen: the one before it lays the start of this page out again past
      // its last page, clipped away
      const mine = boxes.current.filter((x) => x.flow === col.flow);
      const shown = mine
        .map((x) => ({ x, r: live(x) }))
        .filter(({ r }) => r.right > col.rect.left + 1 && r.left < col.rect.right - 1);
      if (tint) {
        if (shown.length) {
          const top = Math.min(...shown.map(({ r }) => r.top));
          const bottom = Math.max(...shown.map(({ r }) => r.bottom));
          const left = Math.max(0, col.rect.left - 10);
          tint.style.transform = `translate(${left}px, ${top - 4}px)`;
          tint.style.width = `${Math.min(vw - left, col.rect.width + 20)}px`;
          tint.style.height = `${bottom - top + 8}px`;
          tint.hidden = false;
        } else tint.hidden = true;
      }
      if (!s) return;
      // an end on this page gets its knob; one elsewhere is parked at the page's top (before this
      // page) or foot (after it). One not laid out at all is a section or more away: the start
      // behind, the end ahead.
      const end = (flag: 'isA' | 'isZ'): { y: number } | { side: 'before' | 'after' } => {
        const here = shown.find(({ x }) => x[flag]);
        if (here) return { y: flag === 'isA' ? here.r.top - 4 : here.r.bottom + 4 };
        const own = mine.find((x) => x[flag]);
        if (own) return { side: live(own).left < col.rect.left ? 'before' : 'after' };
        const other = boxes.current.find((x) => x[flag] && x.flow.isConnected);
        if (other) return { side: cmp(firstMark(other.flow), firstMark(col.flow)) < 0 ? 'before' : 'after' };
        return { side: flag === 'isA' ? 'before' : 'after' };
      };
      placeKnob(startRef.current, end('isA'), col.rect, s.a.page);
      placeKnob(endRef.current, end('isZ'), col.rect, s.z.page);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- tap a paragraph: clip it, or stretch the band to it (Classic's tap-to-snap)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element | null;
      const b = bridge();
      if (!t?.closest('.sp-track') || drag.current || !b) return;
      const u = unitOf(t, b);
      if (!u) return;
      const cur = spanRef.current;
      let next: Span = u;
      if (cur && !provisional.current && !inside(u, cur)) {
        const both = join(cur, u);
        if (!tooLong(both)) next = both; // within the page limit, or start over here
      }
      provisional.current = false;
      setSpan(next);
    };
    window.addEventListener('click', onClick, { passive: true });
    return () => window.removeEventListener('click', onClick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- dragging a knob: paragraph by paragraph; held past the page's edge, the page turns
  const turnTimer = useRef(0);
  const stopTurning = () => {
    window.clearTimeout(turnTimer.current);
    turnTimer.current = 0;
  };
  useEffect(() => stopTurning, []);
  const set = (which: 'start' | 'end', u: Unit) => {
    const s = spanRef.current;
    if (!s) return;
    const next: Span = which === 'start' ? { ...s, start: u.start, a: u.a } : { ...s, end: u.end, z: u.z };
    if (cmp(next.start, next.end) > 0 || tooLong(next)) return; // knobs can't cross; 5 PDF pages at most
    if (cmp(next.start, s.start) || cmp(next.end, s.end)) setSpan(next);
  };
  const unitAtY = (y: number): Unit | null => {
    const b = bridge();
    const col = visibleColumn()?.rect;
    if (!b || !col) return null;
    const cy = Math.max(col.top + 2, Math.min(col.bottom - 2, y));
    // the paragraph under the column at this height, or the nearest above it (a gap between two)
    for (let k = 0; k < 40; k++) {
      for (const x of [col.left + col.width / 2, col.left + 8, col.right - 8]) {
        const el = document.elementsFromPoint(x, cy - k * 6).find((n) => n.closest('.sp-track .sp-flow > *'));
        const u = el && unitOf(el, b);
        if (u) return u;
      }
    }
    return null;
  };
  const follow = (which: 'start' | 'end', y: number) => {
    const u = unitAtY(y);
    if (u) set(which, u);
    // past the page's top (start) or foot (end): turn after a moment, and take in that page
    const col = visibleColumn()?.rect;
    const dir = !col ? 0 : which === 'start' && y < col.top - PAST ? -1 : which === 'end' && y > col.bottom + PAST ? 1 : 0;
    if (!dir) return stopTurning();
    if (turnTimer.current) return;
    const fire = (ms: number) => {
      turnTimer.current = window.setTimeout(() => {
        const d = drag.current;
        const b = bridge();
        if (!d || !b) return stopTurning();
        b.turn(dir as 1 | -1);
        window.setTimeout(() => {
          const seen = screenUnits(b);
          const u2 = dir < 0 ? seen[0] : seen[seen.length - 1];
          // the page turned for this knob, so it takes the page in even if the finger has just lifted
          if (u2) set(which, u2);
        }, 420);
        fire(AGAIN_MS);
      }, ms);
    };
    fire(HOLD_MS);
  };
  const onDown = (which: 'start' | 'end') => (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { which, y: e.clientY, moved: false };
    provisional.current = false;
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientY - d.y) > 6) d.moved = true;
    if (!d.moved) return;
    // the knob sits above (▲) or below (▼) its line: follow the line, not the knob
    follow(d.which, e.clientY + (d.which === 'start' ? 26 : -26));
  };
  const onUp = (which: 'start' | 'end') => () => {
    const d = drag.current;
    stopTurning();
    // a tap on a knob parked at the page's edge goes to its end of the clip
    const parked = (which === 'start' ? startRef : endRef).current?.dataset.off;
    if (d && !d.moved && parked) jump(which);
    window.setTimeout(() => (drag.current = null), 0); // the click after a drag picks nothing
  };
  const jump = (which: 'start' | 'end') => {
    const s = spanRef.current;
    if (!s) return;
    const p = which === 'start' ? s.a : s.z;
    reader.current?.goToPage(p.page, which === 'start' ? p.y : Math.max(0, p.y - 0.3));
  };

  const knob = (which: 'start' | 'end') => (
    <div
      ref={which === 'start' ? startRef : endRef}
      className="clip-handle"
      data-handle={which}
      style={{ transform: 'translateY(-200px)' }}
    >
      <div className="clip-line" />
      <button
        data-part="Clip handles"
        type="button"
        className="clip-knob"
        aria-label={which === 'start' ? 'Clip start' : 'Clip end'}
        onPointerDown={onDown(which)}
        onPointerMove={onMove}
        onPointerUp={onUp(which)}
        onPointerCancel={onUp(which)}
      >
        <span aria-hidden>{which === 'start' ? '▲' : '▼'}</span>
      </button>
      <span className="clip-tag" aria-hidden />
    </div>
  );

  return (
    <>
      <div className="clip-in-spread pointer-events-none fixed inset-0 z-[36]">
        <div ref={tintRef} className="clip-tint" hidden />
        <div className="pointer-events-auto">
          {knob('start')}
          {knob('end')}
        </div>
      </div>
      <ClipToolbar range={span && toClip(span)} onCancel={onCancel} onSave={(r) => onSave(r)} onExport={(r) => onExport(r)} />
    </>
  );
}

const firstMark = (flow: HTMLElement) => {
  const m = flow.querySelector<HTMLElement>('[data-p]');
  return { page: +(m?.dataset.p ?? 0), b: +(m?.dataset.b ?? 0), c: +(m?.dataset.c ?? 0) };
};

/** Puts a knob on its paragraph's edge, or parks it at the page's top or foot with "‹ p. N". */
function placeKnob(el: HTMLDivElement | null, at: { y: number } | { side: 'before' | 'after' }, col: DOMRect, page: number) {
  if (!el) return;
  const side = 'side' in at ? at.side : null;
  el.style.transform = `translateY(${side ? (side === 'before' ? col.top + 2 : col.bottom - 2) : (at as { y: number }).y}px)`;
  el.dataset.off = side ? (side === 'before' ? 'above' : 'below') : '';
  const tag = el.querySelector('.clip-tag');
  if (tag) tag.textContent = side ? (side === 'before' ? `‹ p. ${page}` : `p. ${page} ›`) : '';
}

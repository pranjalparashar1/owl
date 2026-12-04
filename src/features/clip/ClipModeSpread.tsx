/**
 * Clip Mode in Spread, without leaving it (2.4.5.2): Classic's Clip Mode (the tinted band, the ▲ ▼
 * knobs, tap a paragraph, the toolbar) drawn over Spread's own pages. 2.4.5.3 (pranjal: a 2- or
 * 3-line quote needs a whole paragraph otherwise): the knobs move a line at a time, like Classic's.
 * Each Spread line maps to the PDF line it starts in (spreadText.ts), so Save and Export cut whole
 * PDF lines from the real page behind the band. Nothing is mapped or painted word by word (2.4.5's
 * word highlight was too fragile on reflowed text).
 *
 * - Opens on the page on screen; a tap on a paragraph clips it, a tap on another (on this page or
 *   after a swipe) stretches the band to it, as in Classic.
 * - Drag ▲ or ▼: it snaps to the line under the finger. Held past the top or foot of the page, it
 *   turns the page back or on, and takes in that page.
 * - An end on another page parks its knob at the page's edge with "‹ p. N"; tap it to go there.
 * - Swipes still turn the page; taps never do while clipping.
 */
import { useEffect, useRef, useState } from 'react';
import type { ReaderHandle } from '../../components/readerTypes';
import type { ClipRange } from '../../types';
import { ClipToolbar } from './ClipMode';
import { MAX_CLIP_PAGES } from './layout';
import { cmp, join, screenLines, spanOfClip, toClip, unitOf, visibleColumn, within, type Line, type Span } from './spreadText';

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
      const seen = lines().lines;
      if (!seen.length) {
        if (tries++ < 120) raf = requestAnimationFrame(init);
        return;
      }
      const fromExport = initial && spanOfClip(initial, seen);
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

  // ---- the lines of the page on screen, measured once per page (again when the pages change),
  // kept relative to their section's column flow, which moves as pages turn
  const cache = useRef<{ at: number; key: string; flow: HTMLElement | null; rect: DOMRect | null; lines: Line[] }>({
    at: 0,
    key: '',
    flow: null,
    rect: null,
    lines: [],
  });
  const dirty = useRef(true);
  useEffect(() => {
    const track = document.querySelector('.sp-track');
    if (!track) return;
    const mo = new MutationObserver(() => (dirty.current = true));
    mo.observe(track, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  const lines = () => {
    const b = bridge();
    const col = visibleColumn();
    if (!b || !col) return (cache.current = { at: 0, key: '', flow: null, rect: null, lines: [] });
    const f = col.flow.getBoundingClientRect();
    // which column of the flow (not where it is mid-turn)
    const key = String(Math.round((col.rect.left - f.left) / Math.max(1, col.rect.width)));
    const c = cache.current;
    const now = performance.now();
    // measured again a few times a second too: a page just turned or laid out can be measured before
    // it settles (lines whose characters weren't hit yet are left out)
    if (!dirty.current && c.flow === col.flow && c.key === key && now - c.at < 250) return { ...c, rect: col.rect };
    // a page mid-turn is partly off screen, where no caret is found: measure it, keep it only once still
    dirty.current = col.rect.left < -1 || col.rect.right > innerWidth + 1;
    return (cache.current = { at: now, key, flow: col.flow, rect: col.rect, lines: screenLines(b, col) });
  };

  // ---- per frame (Clip Mode only): the band over the clipped lines on this page, knobs on its ends
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const s = spanRef.current;
      const { flow, rect, lines: ls } = lines();
      const tint = tintRef.current;
      if (!flow || !rect || !ls.length) {
        if (tint) tint.hidden = true;
        return;
      }
      const fy = flow.getBoundingClientRect().top;
      const vw = innerWidth;
      const k = ls.map((l) => (s ? within(l, s) : false));
      const first = k.indexOf(true);
      const last = k.lastIndexOf(true);
      if (tint) {
        if (first >= 0) {
          const left = Math.max(0, rect.left - 10);
          tint.style.transform = `translate(${left}px, ${fy + ls[first].top - 3}px)`;
          tint.style.width = `${Math.min(vw - left, rect.width + 20)}px`;
          tint.style.height = `${ls[last].bottom - ls[first].top + 6}px`;
          tint.hidden = false;
        } else tint.hidden = true;
      }
      if (!s) return;
      // the clip's first line is here when the line before it isn't in (or it starts the page and
      // the clip starts with it); likewise its last line. Otherwise the knob waits at the page's
      // top (an end before this page) or foot (after it).
      const startHere = first >= 0 && (first > 0 || cmp(s.start, ls[0].start) === 0);
      const endHere =
        last >= 0 &&
        (last < ls.length - 1 ||
          (s.end.page === ls[last].end.page && s.end.b === ls[last].end.b && s.end.c <= ls[last].end.c + 2));
      const before = (p: typeof s.start) => cmp(p, ls[0].start) < 0;
      placeKnob(
        startRef.current,
        startHere ? { y: fy + ls[first].top - 3 } : { side: first >= 0 || before(s.start) ? 'before' : 'after' },
        rect,
        s.a.page,
      );
      placeKnob(
        endRef.current,
        endHere ? { y: fy + ls[last].bottom + 3 } : { side: last >= 0 || !before(s.end) ? 'after' : 'before' },
        rect,
        s.z.page,
      );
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
      if (cur && !provisional.current && !(within(u, cur) && cmp(u.end, cur.end) <= 0)) {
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
  const set = (which: 'start' | 'end', u: Span) => {
    const s = spanRef.current;
    if (!s) return;
    const next: Span = which === 'start' ? { ...s, start: u.start, a: u.a } : { ...s, end: u.end, z: u.z };
    if (cmp(next.start, next.end) >= 0 || tooLong(next)) return; // knobs can't cross; 5 PDF pages at most
    if (cmp(next.start, s.start) || cmp(next.end, s.end)) setSpan(next);
  };
  /** The line of the page on screen nearest a height. */
  const lineAtY = (y: number): Line | null => {
    const { flow, lines: ls } = lines();
    if (!flow || !ls.length) return null;
    const fy = flow.getBoundingClientRect().top;
    let best: Line | null = null;
    let d = Infinity;
    for (const l of ls) {
      const dl = y < fy + l.top ? fy + l.top - y : y > fy + l.bottom ? y - fy - l.bottom : 0;
      if (dl < d) [best, d] = [l, dl];
    }
    return best;
  };
  const follow = (which: 'start' | 'end', y: number) => {
    const l = lineAtY(y);
    if (l) set(which, l);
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
          const seen = lines().lines;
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
    follow(d.which, e.clientY + (d.which === 'start' ? 30 : -30));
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

/** Puts a knob on its line's edge, or parks it at the page's top or foot with "‹ p. N". */
function placeKnob(el: HTMLDivElement | null, at: { y: number } | { side: 'before' | 'after' }, col: DOMRect, page: number) {
  if (!el) return;
  const side = 'side' in at ? at.side : null;
  el.style.transform = `translateY(${side ? (side === 'before' ? col.top + 2 : col.bottom - 2) : (at as { y: number }).y}px)`;
  el.dataset.off = side ? (side === 'before' ? 'above' : 'below') : '';
  const tag = el.querySelector('.clip-tag');
  if (tag) tag.textContent = side ? (side === 'before' ? `‹ p. ${page}` : `p. ${page} ›`) : '';
}

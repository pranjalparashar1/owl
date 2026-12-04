/**
 * 2.4.5.2 Clip in Spread, a whole paragraph at a time. Every paragraph, heading and figure Spread
 * lays out is a "unit": the elements of one .sp-flow, a paragraph cut at a page edge
 * (.sp-split / .sp-cont) counted once. A unit knows its blocks (data-p/b/c marks, book.ts `mark`)
 * and so its exact place on the PDF page: a text block's top and bottom come from the PDF
 * (extract.ts y0/y1), a figure's or scan strip's from its crop (data-rect). Nothing is mapped
 * word by word, so the clip that's saved and exported is exactly the PDF's paragraphs.
 */
import type { BookPoint, ClipRange } from '../../types';
import type { SpreadClipBridge, SpreadPos as Pos } from '../../components/readerTypes';

export const cmp = (a: Pos, b: Pos) => a.page - b.page || a.b - b.b || a.c - b.c;
/** A character index past any block's end. */
const END = 1e9;

export interface Span {
  /** the first unit's place and the last unit's end, in the book */
  start: Pos;
  end: Pos;
  /** the same two on the PDF page: top of the first block, foot of the last */
  a: BookPoint;
  z: BookPoint;
}
export interface Unit extends Span {
  /** its elements (a paragraph cut at page edges has several) */
  els: HTMLElement[];
}

const posOf = (el: HTMLElement): Pos => ({ page: +el.dataset.p!, b: +el.dataset.b!, c: +el.dataset.c! });
const markIn = (el: HTMLElement, last = false) => {
  if (el.dataset.p !== undefined) return el;
  const all = el.querySelectorAll<HTMLElement>('[data-p]');
  return all[last ? all.length - 1 : 0] ?? null;
};

/** The unit an element of the book is in (null for anything else). */
export function unitOf(target: Element, bridge: SpreadClipBridge): Unit | null {
  const el = target.closest<HTMLElement>('.sp-track .sp-flow > *');
  if (!el || el.classList.contains('sp-end')) return null;
  if (el.tagName === 'FIGURE') {
    const at = posOf(el);
    const [, y0, , y1] = (el.dataset.rect ?? '0,0,0,1').split(',').map(Number);
    return { els: [el], start: at, end: at, a: { page: at.page, y: y0 }, z: { page: at.page, y: y1 } };
  }
  let head = el;
  while (head.classList.contains('sp-cont') && head.previousElementSibling?.classList.contains('sp-split'))
    head = head.previousElementSibling as HTMLElement;
  const els = [head];
  let tail = head;
  while (tail.classList.contains('sp-split') && tail.nextElementSibling?.classList.contains('sp-cont')) {
    tail = tail.nextElementSibling as HTMLElement;
    els.push(tail);
  }
  const f = markIn(head);
  const l = markIn(tail, true);
  if (!f || !l) return null;
  const s = posOf(f);
  const e = posOf(l);
  const ys = bridge.blockY(s.page, s.b);
  const ye = bridge.blockY(e.page, e.b);
  return {
    els,
    start: { page: s.page, b: s.b, c: 0 },
    end: { page: e.page, b: e.b, c: END },
    a: { page: s.page, y: ys?.y0 ?? 0 },
    z: { page: e.page, y: ye?.y1 ?? 1 },
  };
}

/** Every unit laid out now, in reading order. */
export function units(bridge: SpreadClipBridge): Unit[] {
  const out: Unit[] = [];
  const seen = new Set<HTMLElement>();
  for (const el of document.querySelectorAll<HTMLElement>('.sp-track .sp-flow > :not(.sp-end)')) {
    if (seen.has(el)) continue;
    const u = unitOf(el, bridge);
    if (!u) continue;
    u.els.forEach((x) => seen.add(x));
    out.push(u);
  }
  return out.sort((x, y) => cmp(x.start, y.start));
}

/** The text column of the page on screen, and the section's flow it's a column of (found by
 * what's under the screen's middle: only the section showing this page is hit, as the one before
 * it lays this page's start out again past its last page, clipped away). */
export function visibleColumn(): { rect: DOMRect; flow: HTMLElement } | null {
  const cx = innerWidth / 2;
  for (const fy of [0.45, 0.3, 0.6]) {
    const hit = document.elementsFromPoint(cx, innerHeight * fy).find((n) => n.closest('.sp-track .sp-flow'));
    const flow = hit?.closest<HTMLElement>('.sp-flow');
    if (!flow) continue;
    const r = flow.getBoundingClientRect(); // its first column (columns run on to the right)
    const w = parseFloat(flow.style.width) || r.width;
    const k = r.width / w; // the page drawn back while clipping scales it
    const pitch = (w + (parseFloat(flow.style.columnGap) || 0)) * k;
    const col = Math.round((cx - r.left - r.width / 2) / pitch);
    return { rect: new DOMRect(r.left + col * pitch, r.top, r.width, r.height), flow };
  }
  return null;
}

/** The units on the page on screen, first to last. */
export function screenUnits(bridge: SpreadClipBridge): Unit[] {
  const col = visibleColumn();
  if (!col) return [];
  const { rect, flow } = col;
  const here = (el: HTMLElement) =>
    flow.contains(el) && [...el.getClientRects()].some((r) => r.width > 0 && r.right > rect.left + 1 && r.left < rect.right - 1);
  return units(bridge).filter((u) => u.els.some(here));
}

/** The smallest span holding both. */
export function join(x: Span, y: Span): Span {
  const first = cmp(x.start, y.start) <= 0 ? x : y;
  const last = cmp(x.end, y.end) >= 0 ? x : y;
  return { start: first.start, a: first.a, end: last.end, z: last.z };
}
export const inside = (u: Span, s: Span) => cmp(u.start, s.start) >= 0 && cmp(u.end, s.end) <= 0;

/** The span as a clip on the PDF page (a little air above and below, as Classic's line snapping gives). */
export const toClip = (s: Span): ClipRange => ({
  start: { page: s.a.page, y: Math.max(0, s.a.y - 0.004) },
  end: { page: s.z.page, y: Math.min(1, s.z.y + 0.004) },
});

/** The paragraphs a Spread text selection touches, whole. */
export function selectionSpan(bridge: SpreadClipBridge | undefined): Span | null {
  const sel = document.getSelection();
  if (!bridge || !sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const el = (n: Node) => (n.nodeType === 1 ? (n as Element) : n.parentElement);
  const a = el(r.startContainer) && unitOf(el(r.startContainer)!, bridge);
  const b = el(r.endContainer) && unitOf(el(r.endContainer)!, bridge);
  return a && b ? join(a, b) : (a ?? b ?? null);
}

/** The laid-out units a clip on the PDF page covers (Export's Adjust), as one span. */
export function spanOfClip(range: ClipRange, bridge: SpreadClipBridge): Span | null {
  const key = (p: BookPoint) => p.page + p.y;
  const lo = key(range.start) - 0.006;
  const hi = key(range.end) + 0.006;
  const hit = units(bridge).filter((u) => key(u.a) >= lo && key(u.z) <= hi);
  return hit.length ? join(hit[0], hit[hit.length - 1]) : null;
}

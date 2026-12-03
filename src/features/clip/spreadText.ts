/**
 * 2.4.5 Clips in Spread: between the typeset book's DOM and its places (Pos: PDF page, block,
 * character). Spread marks each run of a block it lays out with data-p/b/c (book.ts `mark`), so a
 * DOM point is a Pos and back, whatever the text size, screen or section the words are in.
 */
import type { ClipRange } from '../../types';
import type { SpreadClipBridge, SpreadPos } from '../../components/readerTypes';

export type Pos = SpreadPos;
export const cmp = (a: Pos, b: Pos) => a.page - b.page || a.b - b.b || a.c - b.c;
/** A character index past any block's end: "to the end of this block". */
export const BLOCK_END = 1e6;

const plainLen = (s: string) => s.length - (s.match(/\u00ad/g)?.length ?? 0);
/** The index in `s` of its `n`-th character not counting soft hyphens. */
function rawIndex(s: string, n: number): number {
  let k = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 0xad) continue;
    if (k++ === n) return i;
  }
  return s.length;
}
const posOf = (el: HTMLElement): Pos => ({ page: +el.dataset.p!, b: +el.dataset.b!, c: +el.dataset.c! });
const marksIn = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('[data-p]')];

/** The laid-out sections' text columns, in reading order. */
export function flows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.sp-track .sp-flow')]
    .map((f) => ({ f, m: f.querySelector<HTMLElement>('[data-p]') }))
    .filter((x) => x.m)
    .sort((a, b) => cmp(posOf(a.m!), posOf(b.m!)))
    .map((x) => x.f);
}

/** The Pos of a DOM boundary point inside the book's text, or null outside it. */
export function posAtDom(node: Node, offset: number): Pos | null {
  const el = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest<HTMLElement>('.sp-flow [data-p]');
  if (!el) return null;
  const at = posOf(el);
  if (el.tagName === 'FIGURE') return at;
  const r = document.createRange();
  r.setStart(el, 0);
  try {
    r.setEnd(node, offset);
  } catch {
    return at;
  }
  return { ...at, c: at.c + plainLen(r.toString()) };
}

type Boundary = { node: Node; offset: number };
const after = (el: Node): Boundary => ({
  node: el.parentNode!,
  offset: [...el.parentNode!.childNodes].indexOf(el as ChildNode) + 1,
});

/** Where `p` falls in one section's column flow: a DOM boundary, or -1 when it's before all of it. */
function boundary(flow: HTMLElement, p: Pos): Boundary | -1 {
  const list = marksIn(flow);
  let best = -1;
  for (let i = 0; i < list.length; i++) if (cmp(posOf(list[i]), p) <= 0) best = i;
  if (best < 0) return -1;
  const el = list[best];
  const at = posOf(el);
  if (el.tagName === 'FIGURE') {
    if (cmp(at, p) === 0) return { node: el.parentNode!, offset: [...el.parentNode!.childNodes].indexOf(el) };
    return after(el);
  }
  if (at.page === p.page && at.b === p.b) {
    let off = p.c - at.c;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
      const len = plainLen(n.data);
      if (off <= len) return { node: n, offset: rawIndex(n.data, off) };
      off -= len;
    }
  }
  return after(el);
}

/** The clip as DOM ranges, one per laid-out section it touches (empty where it isn't laid out). */
export function rangesOf(start: Pos, end: Pos): Range[] {
  const out: Range[] = [];
  for (const flow of flows()) {
    const b = boundary(flow, end);
    if (b === -1) continue;
    const a = boundary(flow, start);
    const r = document.createRange();
    if (a === -1) r.setStart(flow, 0);
    else r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset); // an end before the start collapses the range
    if (!r.collapsed && r.toString().trim()) out.push(r);
    else if (!r.collapsed && r.cloneContents().querySelector('figure')) out.push(r);
  }
  return out;
}

/** Whether `p` (a clip's start) is laid out in this section, not before it. */
export function startShownIn(flow: HTMLElement, p: Pos): boolean {
  const m = flow.querySelector<HTMLElement>('[data-p]');
  return !!m && cmp(p, posOf(m)) >= 0;
}
/** Whether `p` (a clip's end) is laid out in this section, not after it (`next`: the section after). */
export function endShownIn(flow: HTMLElement, next: HTMLElement | undefined, p: Pos): boolean {
  const list = marksIn(flow);
  const last = list[list.length - 1];
  if (!last) return false;
  const at = posOf(last);
  const len = last.tagName === 'FIGURE' ? 1 : plainLen(last.textContent ?? '');
  if (cmp(p, { ...at, c: at.c + len }) <= 0) return true;
  if (p.page !== at.page || p.b !== at.b || p.c < BLOCK_END) return false;
  // to the end of this block: it ends here unless the next section carries it on
  const m = next?.querySelector<HTMLElement>('[data-p]');
  return !(m && +m.dataset.p! === at.page && +m.dataset.b! === at.b);
}

/** The box of the first (or last) character of a range, for a handle. */
export function edgeRect(r: Range, which: 'start' | 'end'): DOMRect | null {
  const root = r.commonAncestorContainer;
  const texts: Text[] = [];
  if (root.nodeType === 3) texts.push(root as Text);
  else {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) if (r.intersectsNode(n)) texts.push(n);
  }
  if (which === 'end') texts.reverse();
  const c = document.createRange();
  for (const t of texts) {
    const lo = t === r.startContainer ? r.startOffset : 0;
    const hi = t === r.endContainer ? r.endOffset : t.data.length;
    const order = which === 'start' ? range(lo, hi) : range(lo, hi).reverse();
    for (const i of order) {
      if (/[\s\u00ad]/.test(t.data[i])) continue;
      c.setStart(t, i);
      c.setEnd(t, i + 1);
      const rs = [...c.getClientRects()].filter((x) => x.width > 0);
      const box = which === 'start' ? rs[0] : rs[rs.length - 1];
      if (box) return box;
    }
  }
  // a figure-only clip
  const fig = r.cloneContents().querySelector('figure') ? (root as Element).querySelector?.('figure[data-clip]') : null;
  return fig?.getBoundingClientRect() ?? null;
}
const range = (lo: number, hi: number) => Array.from({ length: Math.max(0, hi - lo) }, (_, k) => lo + k);

/** The caret under a screen point (null off the text). */
export function caretAt(x: number, y: number): Boundary | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = d.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}

const WORD = /[\p{L}\p{N}\u00ad'’-]/u;
const OPENERS = /[“"‘([]/;
const CLOSERS = /[.,;:!?”"’)\]…]/;
/** A caret moved out to the edge of the word it's in: back for a start, on for an end (with the
 * punctuation that belongs to the word: an opening quote before, a full stop or closing quote after). */
export function snapWord(b: Boundary, which: 'start' | 'end'): Boundary {
  if (b.node.nodeType !== 3) return b;
  const s = (b.node as Text).data;
  let i = b.offset;
  if (which === 'start') {
    while (i > 0 && WORD.test(s[i - 1])) i--;
    while (i > 0 && OPENERS.test(s[i - 1])) i--;
  } else {
    while (i < s.length && WORD.test(s[i])) i++;
    while (i < s.length && CLOSERS.test(s[i])) i++;
  }
  return { node: b.node, offset: i };
}

/** The Pos of the word under a screen point. */
export function wordPosAt(x: number, y: number, which: 'start' | 'end'): Pos | null {
  const c = caretAt(x, y);
  if (!c) return null;
  const s = snapWord(c, which);
  return posAtDom(s.node, s.offset);
}

/** The paragraph (or heading, or figure) an element is part of, as a Pos range: a paragraph cut at
 * a page edge (.sp-split / .sp-cont) is one paragraph, from its block's start to its end. */
export function paragraphOf(target: Element): { start: Pos; end: Pos } | null {
  const el = target.closest<HTMLElement>('.sp-flow > *');
  if (!el || el.classList.contains('sp-end')) return null;
  if (el.tagName === 'FIGURE') {
    const at = posOf(el);
    return { start: at, end: { ...at, c: 1 } };
  }
  let first = el;
  while (first.classList.contains('sp-cont') && first.previousElementSibling) first = first.previousElementSibling as HTMLElement;
  let last = el;
  while (last.classList.contains('sp-split') && last.nextElementSibling) last = last.nextElementSibling as HTMLElement;
  const a = first.querySelector<HTMLElement>('[data-p]');
  const lm = marksIn(last);
  const z = lm[lm.length - 1];
  if (!a || !z) return null;
  return { start: { ...posOf(a), c: 0 }, end: { ...posOf(z), c: BLOCK_END } };
}

/** The words of the page on screen, from its first to its last. */
export function screenRange(): { start: Pos; end: Pos } | null {
  const vw = innerWidth;
  // above the Clip toolbar
  const foot = document.querySelector('[role="toolbar"]')?.getBoundingClientRect().top ?? innerHeight;
  let first: DOMRect | null = null;
  let last: DOMRect | null = null;
  for (const f of flows())
    for (const el of f.querySelectorAll<HTMLElement>(':scope > p, :scope > h2, :scope > h3, :scope > h4'))
      for (const r of el.getClientRects()) {
        if (r.width <= 0 || r.left < -1 || r.right > vw + 1 || r.bottom > foot) continue;
        if (!first || r.top < first.top) first = r;
        if (!last || r.bottom > last.bottom) last = r;
      }
  if (!first || !last) return null;
  const a = wordPosAt(first.left + 2, first.top + 4, 'start');
  const b = wordPosAt(last.right - 2, last.bottom - 4, 'end');
  return a && b && cmp(a, b) < 0 ? { start: a, end: b } : null;
}

/** The text selected in Spread (a long press), as a clip in the PDF's own coordinates. */
export function selectionClip(bridge: SpreadClipBridge | undefined): ClipRange | null {
  const sel = document.getSelection();
  if (!bridge || !sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const a = posAtDom(r.startContainer, r.startOffset);
  const b = posAtDom(r.endContainer, r.endOffset);
  return a && b && cmp(a, b) < 0 ? toPdf(bridge, a, b) : null;
}

/** A Spread clip in the PDF's coordinates (what Classic, Save and Export use): the PDF lines
 * holding its first and last words. */
export function toPdf(bridge: SpreadClipBridge, a: Pos, b: Pos): ClipRange {
  const s = bridge.toPdf(a);
  const e = bridge.toPdf(b);
  return { start: { page: s.page, y: Math.min(1, s.y + 0.002) }, end: { page: e.page, y: Math.max(0, e.y - 0.002) } };
}

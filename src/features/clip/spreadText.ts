/**
 * Clip in Spread (2.4.5.2; by line since 2.4.5.3). The band moves over Spread's own lines; each
 * line is a place in the book (data-p/b/c marks, book.ts `mark`: PDF page, block, character), and
 * since 2.4.5.3 every text block keeps where its PDF lines start (extract.ts `ln`), so a Spread line
 * maps to the PDF line it starts in (`spreadClip.lineY`). Save and Export cut those whole PDF
 * lines from the real page: nothing is painted on or mapped word by word.
 */
import type { BookPoint, ClipRange } from '../../types';
import type { SpreadClipBridge, SpreadPos as Pos } from '../../components/readerTypes';

export const cmp = (a: Pos, b: Pos) => a.page - b.page || a.b - b.b || a.c - b.c;

export interface Span {
  /** first character in, and the place just past the last one */
  start: Pos;
  end: Pos;
  /** the same two on the PDF page: top of the first PDF line, foot of the last */
  a: BookPoint;
  z: BookPoint;
}
/** A paragraph, heading or figure (a tap's unit). */
export interface Unit extends Span {
  els: HTMLElement[];
}
/** One line of Spread's page on screen (or a figure), placed relative to its section's column flow. */
export interface Line extends Span {
  top: number;
  bottom: number;
}

const plainLen = (s: string) => s.length - (s.match(/­/g)?.length ?? 0);
const posOf = (el: HTMLElement): Pos => ({ page: +el.dataset.p!, b: +el.dataset.b!, c: +el.dataset.c! });
const marksOf = (el: HTMLElement) => (el.dataset.p !== undefined ? [el] : [...el.querySelectorAll<HTMLElement>('[data-p]')]);
/** The place just past a mark's text. */
const endOf = (m: HTMLElement): Pos => {
  const at = posOf(m);
  return m.tagName === 'FIGURE' ? { ...at, c: at.c + 1 } : { ...at, c: at.c + plainLen(m.textContent ?? '') };
};

/** A text place's PDF line top (start) or foot (end: the line of the character before it). */
function pdfY(bridge: SpreadClipBridge, p: Pos, which: 'start' | 'end'): BookPoint {
  const y = bridge.lineY(p.page, p.b, which === 'start' ? p.c : Math.max(0, p.c - 1));
  return { page: p.page, y: y ? (which === 'start' ? y.y0 : y.y1) : which === 'start' ? 0 : 1 };
}
const figSpan = (el: HTMLElement): Span => {
  const at = posOf(el);
  // 2.5.5.1: a picture crossing a page break is drawn past its page's edge; a clip keeps to the page
  const [, y0, , y1] = (el.dataset.rect ?? '0,0,0,1').split(',').map((v) => Math.min(1, Math.max(0, Number(v))));
  return { start: at, end: { ...at, c: at.c + 1 }, a: { page: at.page, y: y0 }, z: { page: at.page, y: y1 } };
};

/** The paragraph (heading, figure) an element of the book is in: a paragraph cut at page edges
 * (.sp-split / .sp-cont) is one unit. Null for anything else. */
export function unitOf(target: Element, bridge: SpreadClipBridge): Unit | null {
  const el = target.closest<HTMLElement>('.sp-track .sp-flow > *');
  if (!el || el.classList.contains('sp-end')) return null;
  if (el.tagName === 'FIGURE') return { els: [el], ...figSpan(el) };
  let head = el;
  while (head.classList.contains('sp-cont') && head.previousElementSibling?.classList.contains('sp-split'))
    head = head.previousElementSibling as HTMLElement;
  const els = [head];
  let tail = head;
  while (tail.classList.contains('sp-split') && tail.nextElementSibling?.classList.contains('sp-cont')) {
    tail = tail.nextElementSibling as HTMLElement;
    els.push(tail);
  }
  const f = marksOf(head)[0];
  const tm = marksOf(tail);
  const l = tm[tm.length - 1];
  if (!f || !l) return null;
  const start = posOf(f);
  const end = endOf(l);
  return { els, start, end, a: pdfY(bridge, start, 'start'), z: pdfY(bridge, end, 'end') };
}

/** The place of a DOM boundary point inside Spread's text, or null outside it. */
function posAtDom(node: Node, offset: number): Pos | null {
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
function caretPos(x: number, y: number): Pos | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? posAtDom(p.offsetNode, p.offset) : null;
  }
  const r = d.caretRangeFromPoint?.(x, y);
  return r ? posAtDom(r.startContainer, r.startOffset) : null;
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

/** The lines (and figures) of the page on screen, top to bottom, with tops and feet relative to
 * the column flow's box (which moves as pages turn). */
export function screenLines(bridge: SpreadClipBridge, col: { rect: DOMRect; flow: HTMLElement }): Line[] {
  const { rect, flow } = col;
  const f = flow.getBoundingClientRect();
  const inCol = (r: DOMRect) => r.width > 0 && r.right > rect.left + 1 && r.left < rect.right - 1;
  const out: Line[] = [];
  const rg = document.createRange();
  for (const el of flow.children as HTMLCollectionOf<HTMLElement>) {
    if (el.classList.contains('sp-end')) continue;
    if (el.tagName === 'FIGURE') {
      const r = el.getBoundingClientRect();
      if (inCol(r)) out.push({ ...figSpan(el), top: r.top - f.top, bottom: r.bottom - f.top });
      continue;
    }
    if (![...el.getClientRects()].some(inCol)) continue;
    rg.selectNodeContents(el);
    // a line is the text boxes sharing a middle (not the boxes of whole inline elements, which can
    // run over several lines and would swallow them)
    const lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.6;
    const rows: Array<{ top: number; bottom: number; left: number; right: number }> = [];
    for (const r of rg.getClientRects()) {
      if (!inCol(r) || r.height <= 0 || r.height > lh * 1.5) continue;
      const mid = (r.top + r.bottom) / 2;
      const row = rows.find((x) => Math.abs((x.top + x.bottom) / 2 - mid) < r.height / 3);
      if (row)
        Object.assign(row, {
          top: Math.min(row.top, r.top),
          bottom: Math.max(row.bottom, r.bottom),
          left: Math.min(row.left, r.left),
          right: Math.max(row.right, r.right),
        });
      else rows.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
    }
    rows.sort((x, y) => x.top - y.top);
    for (const row of rows) {
      const mid = (row.top + row.bottom) / 2;
      // first and last character of the line (a few tries in from each edge: a knob may sit over one)
      let start: Pos | null = null;
      let end: Pos | null = null;
      for (const dx of [1, 10, 24]) start ??= caretPos(row.left + dx, mid);
      for (const dx of [1, 10, 24]) end ??= caretPos(row.right - dx, mid);
      if (!start || !end || cmp(end, start) <= 0) continue;
      out.push({
        start,
        end,
        a: pdfY(bridge, start, 'start'),
        z: pdfY(bridge, end, 'end'),
        top: row.top - f.top,
        bottom: row.bottom - f.top,
      });
    }
  }
  return out;
}

/** The smallest span holding both. */
export function join(x: Span, y: Span): Span {
  const first = cmp(x.start, y.start) <= 0 ? x : y;
  const last = cmp(x.end, y.end) >= 0 ? x : y;
  return { start: first.start, a: first.a, end: last.end, z: last.z };
}
/** A line (or unit) is in the clip when it starts inside it. */
export const within = (u: Span, s: Span) => cmp(u.start, s.start) >= 0 && cmp(u.start, s.end) < 0;

/** The span as a clip on the PDF page (a little air above and below, as Classic's line snapping gives). */
export const toClip = (s: Span): ClipRange => ({
  start: { page: s.a.page, y: Math.max(0, s.a.y - 0.004) },
  end: { page: s.z.page, y: Math.min(1, s.z.y + 0.004) },
});

/** The PDF lines a Spread text selection is in. */
export function selectionSpan(bridge: SpreadClipBridge | undefined): Span | null {
  const sel = document.getSelection();
  if (!bridge || !sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const start = posAtDom(r.startContainer, r.startOffset);
  const end = posAtDom(r.endContainer, r.endOffset);
  if (!start || !end || cmp(start, end) >= 0) return null;
  return { start, end, a: pdfY(bridge, start, 'start'), z: pdfY(bridge, end, 'end') };
}

/** The lines on screen a clip on the PDF page covers (Export's Adjust), as one span. */
export function spanOfClip(range: ClipRange, lines: Line[]): Span | null {
  const key = (p: BookPoint) => p.page + p.y;
  const lo = key(range.start) - 0.006;
  const hi = key(range.end) + 0.006;
  const hit = lines.filter((u) => key(u.a) >= lo && key(u.z) <= hi);
  return hit.length ? join(hit[0], hit[hit.length - 1]) : null;
}

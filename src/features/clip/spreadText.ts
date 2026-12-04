/**
 * 2.4.5.1: a text selection in Spread as a clip on the PDF page. Spread marks each run of a block
 * it lays out with data-p/b/c (book.ts `mark`), so a selected DOM point is a place in the book
 * (PDF page, block, character) and that place a page + fraction. Only Clip Mode's starting range
 * comes from here; the clip itself is made on the real PDF page (Classic's Clip Mode).
 */
import type { ClipRange } from '../../types';
import type { SpreadClipBridge, SpreadPos as Pos } from '../../components/readerTypes';

const cmp = (a: Pos, b: Pos) => a.page - b.page || a.b - b.b || a.c - b.c;
const plainLen = (s: string) => s.length - (s.match(/\u00ad/g)?.length ?? 0);

/** The place of a DOM boundary point inside Spread's text, or null outside it. */
function posAtDom(node: Node, offset: number): Pos | null {
  const el = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest<HTMLElement>('.sp-flow [data-p]');
  if (!el) return null;
  const at = { page: +el.dataset.p!, b: +el.dataset.b!, c: +el.dataset.c! };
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

/** The text selected in Spread, as a clip in the PDF's own coordinates (null without one). */
export function selectionClip(bridge: SpreadClipBridge | undefined): ClipRange | null {
  const sel = document.getSelection();
  if (!bridge || !sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const a = posAtDom(r.startContainer, r.startOffset);
  const b = posAtDom(r.endContainer, r.endOffset);
  if (!a || !b || cmp(a, b) >= 0) return null;
  const s = bridge.toPdf(a);
  const e = bridge.toPdf(b);
  return { start: { page: s.page, y: Math.min(1, s.y + 0.002) }, end: { page: e.page, y: Math.max(0, e.y - 0.002) } };
}

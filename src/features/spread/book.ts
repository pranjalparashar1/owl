/**
 * 2.1 Spread mode: the book blocks of a run of pages, typeset into one section of CSS columns
 * (one column per screen in portrait, two side by side on a wide screen), and the mapping
 * between a place in the book and a column.
 *
 * A place is a Pos: a PDF page, a block on it and a character in that block (for a scanned page,
 * c is how far down it is, in thousandths). It doesn't depend on the text size or the screen, so
 * it survives a relayout, and it converts to and from the page + fraction Classic uses.
 */
import { keepsHyphen, type Block, type FigureBlock, type PageFlow, type Run, type TextBlock } from './extract';
import { stripsOf } from './scan';

export interface Pos {
  page: number;
  b: number;
  c: number;
}
export const cmpPos = (a: Pos, b: Pos) => a.page - b.page || a.b - b.b || a.c - b.c;

const blockText = (b: TextBlock) => b.runs.map((r) => r.t).join('');

/** A page + fraction (Classic's position) as a Pos. */
export function posFromY(flow: PageFlow, y: number): Pos {
  if (flow.scanned) return { page: flow.page, b: 0, c: Math.round(Math.min(1, Math.max(0, y)) * 1000) };
  const bs = flow.blocks;
  for (let i = bs.length - 1; i >= 0; i--) {
    const b = bs[i];
    if (b.y0 <= y + 0.002) {
      if (b.k === 'fig' || y >= b.y1) return { page: flow.page, b: i, c: 0 };
      const len = blockText(b).length;
      const f = (y - b.y0) / Math.max(0.001, b.y1 - b.y0);
      return { page: flow.page, b: i, c: Math.max(0, Math.min(len - 1, Math.floor(len * f))) };
    }
  }
  return { page: flow.page, b: 0, c: 0 };
}

/** A Pos as Classic's page + fraction down it. */
export function yFromPos(flow: PageFlow | undefined, p: Pos): number {
  if (!flow) return 0;
  if (flow.scanned) return p.c / 1000;
  const b = flow.blocks[p.b];
  if (!b) return 0;
  if (b.k === 'fig') return b.y0;
  const len = Math.max(1, blockText(b).length);
  return b.y0 + (b.y1 - b.y0) * Math.min(1, p.c / len);
}

// ---------------------------------------------------------------- joining pages

interface Part {
  page: number;
  b: number;
}
interface Piece {
  k: Block['k'] | 'scan';
  parts: Part[];
}

/** Pages' blocks as pieces: a paragraph carried over a page break is one piece, and a page's
 * notes wait until the paragraph running across the break has ended. 2.5.5.2: so is a picture
 * across a page break, its halves (the page's last, the next page's first) one figure. */
function assemble(flows: PageFlow[], chapterStarts: Set<number>): Piece[] {
  const out: Piece[] = [];
  let held: Piece[] = [];
  let lastP: { piece: Piece; block: TextBlock } | null = null;
  type Held = { piece: Piece; block: FigureBlock; page: number };
  let lastFig: Held | null = null;
  const emit = (p: Piece) => {
    out.push(...held, p);
    held = [];
  };
  for (const flow of flows) {
    if (flow.scanned) {
      emit({ k: 'scan', parts: [{ page: flow.page, b: 0 }] });
      lastP = null;
      lastFig = null;
      continue;
    }
    const was = lastFig as Held | null; // set in the forEach below, which TS doesn't follow
    const carried = was && was.page === flow.page - 1 && !chapterStarts.has(flow.page) ? was : null;
    lastFig = null;
    let first = true;
    flow.blocks.forEach((b, i) => {
      const part = { page: flow.page, b: i };
      if (b.k === 'note') return void held.push({ k: 'note', parts: [part] });
      const isFirst = first;
      first = false;
      if (b.k === 'fig' && !b.src) {
        const meets = carried && Math.abs(b.x0 - carried.block.x0) < 0.03 && Math.abs(b.x1 - carried.block.x1) < 0.03;
        if (isFirst && b.from && carried && meets) {
          carried.piece.parts.push(part);
          lastFig = b.on ? { ...carried, block: b, page: flow.page } : null;
          return;
        }
        if (b.on) {
          const piece: Piece = { k: 'fig', parts: [part] };
          emit(piece);
          lastP = null;
          lastFig = { piece, block: b, page: flow.page };
          return;
        }
      }
      lastFig = null;
      if (
        i === 0 &&
        b.k === 'p' &&
        lastP &&
        lastP.block.open &&
        !b.indent &&
        !b.center &&
        !chapterStarts.has(flow.page) &&
        Math.abs((b.rel ?? 1) - (lastP.block.rel ?? 1)) < 0.1
      ) {
        lastP.piece.parts.push(part);
        lastP.block = b;
        return;
      }
      const piece: Piece = { k: b.k, parts: [part] };
      emit(piece);
      lastP = b.k === 'p' && !b.center ? { piece, block: b } : null;
    });
    // a page that ends on a figure or heading breaks the paragraph
    const last = flow.blocks[flow.blocks.length - 1];
    if (!last || last.k !== 'p') lastP = lastP && last?.k === 'note' ? lastP : null;
  }
  out.push(...held);
  return out;
}

// ---------------------------------------------------------------- typesetting

export interface Geometry {
  /** column width and height, CSS px */
  colW: number;
  colH: number;
  /** distance from one column to the next */
  pitch: number;
  /** columns per screen */
  cols: number;
  /** text size, CSS px */
  font: number;
}

export function sliceRuns(runs: Run[], c0: number, c1: number): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const r of runs) {
    const a = Math.max(c0, at);
    const b = Math.min(c1, at + r.t.length);
    if (b > a) out.push({ ...r, t: r.t.slice(a - at, b - at) });
    at += r.t.length;
    if (at >= c1) break;
  }
  return out;
}

/** 2.1.2.1: puts soft hyphens into words (see setHyphenator); the identity until one is set. */
let hyphenate: (s: string) => string = (s) => s;
/** Sets how text gets its soft hyphens (null: none, leave it to CSS). */
export function setHyphenator(h: ((s: string) => string) | null) {
  hyphenate = h ?? ((s) => s);
}
/** Soft hyphens aren't characters of the book: a Pos counts without them. */
const SHY = /\u00ad/g;
const plainLen = (s: string) => s.length - (s.match(SHY)?.length ?? 0);
/** The index in `s` (which has soft hyphens) of its `n`-th character not counting them. */
function rawIndex(s: string, n: number): number {
  let k = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 0xad) continue;
    if (k++ === n) return i;
  }
  return s.length;
}

function appendRuns(host: HTMLElement, runs: Run[], page: number, font: number, hy: boolean) {
  for (const r of runs) {
    if (r.img) {
      // a picture in the line, drawn later like a figure (see SpreadReader)
      const [x0, y0, x1, y1, em] = r.img;
      const fig = document.createElement('figure');
      fig.className = 'sp-fig sp-inl';
      const h = Math.max(0.6, Math.min(1.6, em)) * font;
      const pw = (x1 - x0) / Math.max(1e-6, y1 - y0);
      fig.style.height = `${Math.round(h)}px`;
      fig.style.width = `${Math.round(h * pw * aspect(page))}px`;
      fig.dataset.rect = [x0, y0, x1, y1].join(',');
      fig.dataset.pg = String(page);
      host.appendChild(fig);
      const rest = r.t.replace('\ufffc', '');
      if (rest) host.appendChild(document.createTextNode(rest));
      continue;
    }
    let node: Node = document.createTextNode(hy ? hyphenate(r.t) : r.t);
    if (r.sup) node = wrap('sup', node);
    if (r.b) node = wrap('b', node);
    if (r.i) node = wrap('i', node);
    host.appendChild(node);
  }
}
const wrap = (tag: string, n: Node) => {
  const e = document.createElement(tag);
  e.appendChild(n);
  return e;
};
/** Page width over height, for an inline picture's shape (set by typeset). */
let aspects = new Map<number, number>();
const aspect = (page: number) => aspects.get(page) ?? 0.66;
const mark = (el: HTMLElement, p: Pos) => {
  el.dataset.p = String(p.page);
  el.dataset.b = String(p.b);
  el.dataset.c = String(p.c);
};

/**
 * Builds a section's DOM: the pieces of `flows` from `start` up to `end` (exclusive; null = to
 * the end of the last page). Every text run sits in a `.sg` span marked with its Pos; figures and
 * scan strips are `<figure>`s marked the same way, drawn later (see SpreadReader).
 */
export function typeset(
  host: HTMLElement,
  flows: PageFlow[],
  chapterStarts: Set<number>,
  start: Pos,
  end: Pos | null,
  g: Geometry,
): void {
  const pieces = assemble(flows, chapterStarts);
  const byPage = new Map(flows.map((f) => [f.page, f]));
  aspects = new Map(flows.map((f) => [f.page, (f.width ?? 2) / (f.height ?? 3)]));
  const frag = document.createDocumentFragment();
  let prevKind: string | null = null;
  let firstAfterOpen = false;
  const before = (p: Part, c: number) => cmpPos({ page: p.page, b: p.b, c }, start) < 0;
  const reached = (p: Part, c: number) => end !== null && cmpPos({ page: p.page, b: p.b, c }, end) >= 0;

  for (const [pi, piece] of pieces.entries()) {
    const flow0 = byPage.get(piece.parts[0].page)!;
    if (piece.k === 'scan') {
      const info = flow0.scan;
      const part = piece.parts[0];
      if (!info || reached(part, Math.round(info.y0 * 1000))) continue;
      const pw = (flow0.width ?? 1) * (info.x1 - info.x0);
      const scale = (g.colW / pw) * (flow0.height ?? 1); // CSS px per page fraction of height
      // short strips (a few lines each) pack a page full, the way lines of text do
      for (const [y0, y1] of stripsOf(info, scale, g.colH / 6)) {
        const c = Math.round(y0 * 1000);
        if (cmpPos({ page: part.page, b: 0, c: Math.round(y1 * 1000) }, start) <= 0) continue;
        if (reached(part, c)) break;
        const fig = document.createElement('figure');
        fig.className = 'sp-fig sp-scan';
        fig.style.width = `${g.colW}px`;
        fig.style.height = `${Math.floor((y1 - y0) * scale)}px`;
        fig.dataset.rect = [info.x0, y0, info.x1, y1].join(',');
        mark(fig, { page: part.page, b: 0, c });
        frag.appendChild(fig);
      }
      prevKind = 'fig';
      continue;
    }
    const block0 = flow0.blocks[piece.parts[0].b];
    if (piece.k === 'fig') {
      const part = piece.parts[0];
      if (before(part, 1) || reached(part, 0)) continue;
      const b = block0 as Extract<Block, { k: 'fig' }>;
      if (b.src) {
        // 2.5, EPUB: the picture itself at its own size, scaled with the text, never past the page
        if (!b.iw || !b.ih) continue;
        const capped = pieces[pi + 1]?.k === 'cap' || pieces[pi - 1]?.k === 'cap';
        const maxH = capped ? g.colH - g.font * 5 : g.colH;
        let w = Math.min(g.colW, (b.iw * g.font) / 16);
        let h = (w * b.ih) / b.iw;
        if (h > maxH) [w, h] = [(maxH * b.iw) / b.ih, maxH];
        const fig = document.createElement('figure');
        fig.className = 'sp-fig sp-pic';
        fig.style.width = `${Math.floor(w)}px`;
        fig.style.height = `${Math.floor(h)}px`;
        fig.dataset.src = b.src;
        fig.dataset.rect = [0, b.y0, 1, b.y1].join(','); // its place on its page, for Clip
        mark(fig, { page: part.page, b: part.b, c: 0 });
        frag.appendChild(fig);
        prevKind = 'fig';
        continue;
      }
      // 2.5.5.2: a picture across a page break is its halves, one under the other
      const halves = piece.parts.map((p) => {
        const f = byPage.get(p.page)!;
        const h = f.blocks[p.b] as FigureBlock;
        return { page: p.page, h, ph: (h.y1 - h.y0) * (f.height ?? 1) };
      });
      const fw = (b.x1 - b.x0) * (flow0.width ?? 1);
      const fh = halves.reduce((s, x) => s + x.ph, 0);
      // a figure keeps its size relative to the text, like the page had it
      const k = g.font / (bodyPts(flow0) || 11);
      // 2.1.3.6: and its width next to the text's: a picture half as wide as the page's text stays
      // narrower than the column (a book's text block is about 3/4 of its page)
      let w = Math.min(g.colW, fw * k, g.colW * Math.min(1, (b.x1 - b.x0) / TEXT_SHARE));
      let h = (w * fh) / fw;
      // 2.1.3.6: room on its page for the caption under it
      const capped = pieces[pi + 1]?.k === 'cap' || pieces[pi - 1]?.k === 'cap';
      const maxH = capped ? g.colH - g.font * 5 : g.colH;
      if (h > maxH) [w, h] = [(maxH * fw) / fh, maxH];
      const fig = document.createElement('figure');
      fig.className = 'sp-fig';
      fig.style.width = `${Math.floor(w)}px`;
      fig.style.height = `${Math.floor(h)}px`;
      fig.dataset.rect = [b.x0, b.y0, b.x1, b.y1].join(',');
      if (halves.length > 1) fig.dataset.parts = halves.map(({ page, h }) => [page, h.x0, h.y0, h.x1, h.y1].join(',')).join(';');
      mark(fig, { page: part.page, b: part.b, c: 0 });
      frag.appendChild(fig);
      prevKind = 'fig';
      continue;
    }
    // text: the parts that fall inside [start, end)
    const tb = block0 as TextBlock;
    let el: HTMLElement;
    // 2.1.2.1: italic under a chapter's title is its subtitle (centred, not bold)
    const sub: boolean = piece.k === 'h' && prevKind === 'h1' && tb.runs.every((r) => r.i || !r.t.trim());
    if (tb.num) {
      el = document.createElement('p');
      el.className = `sp-num${tb.rule ? ' sp-rule' : ''}`;
    } else if (sub) {
      el = document.createElement('p');
      el.className = 'sp-sub';
    } else if (piece.k === 'h') {
      el = document.createElement(tb.level === 1 ? 'h2' : tb.level === 2 ? 'h3' : 'h4');
      el.className = `sp-h${tb.center ? ' sp-center' : ''}`;
      // an italic heading is set in the italic, not made bold too
      if (tb.runs.every((r) => (r.i && !r.b) || !r.t.trim())) el.classList.add('sp-it');
    } else {
      el = document.createElement('p');
      el.className = piece.k === 'cap' ? 'sp-cap' : piece.k === 'note' ? 'sp-note' : 'sp-p';
      if (tb.center) el.classList.add('sp-center');
    }
    let any = false;
    let sliced = false;
    let lastText = '';
    for (const part of piece.parts) {
      const blk = byPage.get(part.page)!.blocks[part.b] as TextBlock;
      const len = blockText(blk).length;
      if (reached(part, 0)) break;
      if (before(part, len)) continue;
      const c0 = cmpPos({ page: part.page, b: part.b, c: 0 }, start) < 0 ? start.c : 0;
      const c1 = end && end.page === part.page && end.b === part.b ? end.c : len;
      if (c0 > 0) sliced = true;
      const runs = sliceRuns(blk.runs, c0, c1);
      if (!runs.length) continue;
      // join with the part before it: drop a hyphen at the page break before a lowercase letter
      if (any) {
        const first = runs[0].t;
        const last = el.lastChild as HTMLElement | null;
        // 2.1.2.3: the book's own words decide here too (keepsHyphen), in any script
        if (/\p{L}-$/u.test(lastText) && /^\p{Ll}/u.test(first) && !keepsHyphen(lastText, first) && last?.lastChild) {
          const t = lastNode(last);
          if (t) t.data = t.data.replace(/-$/, '');
        } else if (!/\s$/.test(lastText) && !/\p{L}-$/u.test(lastText)) el.appendChild(document.createTextNode(' '));
      }
      const sg = document.createElement('span');
      sg.className = 'sg';
      mark(sg, { page: part.page, b: part.b, c: c0 });
      appendRuns(sg, runs, part.page, g.font, piece.k === 'p' && !tb.center && !sub && !tb.num);
      el.appendChild(sg);
      lastText = runs[runs.length - 1].t;
      any = true;
    }
    if (!any) continue;
    if (piece.k === 'p') {
      // book style: every paragraph indented but the first after a heading, figure or break, and
      // one carried over from before this section
      const first = prevKind === null && !tb.indent;
      if (tb.center || sliced || first || (prevKind !== 'p' && prevKind !== 'cap' && prevKind !== 'note')) el.classList.add('ni');
      // 2.5, EPUB: a line after a <br> (verse, an address) runs on under the one before
      if (tb.line) el.classList.add('ni', 'sp-line');
    }
    // a chapter starts on a new page: at its number, when it has one
    const opens = tb.num || (piece.k === 'h' && tb.level === 1 && prevKind !== 'num');
    if (opens && prevKind !== null) el.classList.add('sp-break');
    // 2.1.3.15: and lower on that page, as books sink a chapter's opening (.sp-open); the first line
    // of its first paragraph is set in small caps (.sp-first). Both are CSS only: no text changes.
    if (opens) {
      el.classList.add('sp-open');
      firstAfterOpen = true;
    } else if (piece.k === 'p' && firstAfterOpen && !tb.center) {
      el.classList.add('sp-first');
      firstAfterOpen = false;
    } else if (piece.k !== 'h') firstAfterOpen = false;
    frag.appendChild(el);
    prevKind = tb.num
      ? 'num'
      : sub
        ? 'sub'
        : piece.k === 'h' && tb.level === 1
          ? 'h1'
          : tb.center && piece.k === 'p'
            ? 'center'
            : piece.k;
  }
  const endMark = document.createElement('span');
  endMark.className = 'sp-end';
  frag.appendChild(endMark);
  host.replaceChildren(frag);
}

const lastNode = (el: Node): Text | null => {
  let n: Node | null = el;
  while (n && n.nodeType !== 3) n = n.lastChild;
  return n as Text | null;
};

/** The page's body size in points (most common size), from its paragraphs' relative sizes. */
function bodyPts(flow: PageFlow): number {
  return flow.body ?? 11;
}

// ---------------------------------------------------------------- one paragraph per page

/**
 * 2.1.2.9: a paragraph that runs from one book page (column) into the next becomes two elements,
 * cut where the next page starts. iOS draws no selection highlight in the part of a paragraph
 * that runs on from an earlier column (pranjal's recording: words in a carried-over paragraph
 * selected, Look up offered, nothing highlighted; words in the next paragraph highlighted).
 * Lines are broken greedily (.sp-flow text-wrap: wrap), so cutting at a line start keeps every
 * line where it was. The first part keeps its last line justified (a word hyphenated at the cut
 * goes whole to the next page); the second starts its page.
 */
/**
 * 2.4: how far a box may start left of its column and still belong to it. Safari hangs an opening
 * quote outside the column (`hanging-punctuation` on `.sp-flow`), so a page's first quote starts a
 * few px before the page does. Was 1 px. Must stay under the gap between columns (44 px or more).
 */
const HANG = 16;

export function splitAtColumns(host: HTMLElement, pitch: number): void {
  const h = host.getBoundingClientRect();
  const colAt = (x: number) => Math.floor((x - h.left + HANG) / pitch);
  const rg = range?.();
  if (!rg) return;
  let el = host.firstElementChild as HTMLElement | null;
  while (el) {
    const next = el.nextElementSibling as HTMLElement | null;
    if (el.tagName !== 'P' || el.classList.contains('sp-num') || el.classList.contains('sp-sub')) {
      el = next;
      continue;
    }
    const rects = [...el.getClientRects()].filter((r) => r.width > 0);
    if (rects.length < 2 || colAt(rects[rects.length - 1].left) === colAt(rects[0].left)) {
      el = next;
      continue;
    }
    // the first character laid out past the paragraph's first column
    const edge = h.left + (colAt(rects[0].left) + 1) * pitch - HANG;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let cut: { node: Text; i: number } | null = null;
    for (let n = walker.nextNode() as Text | null; n && !cut; n = walker.nextNode() as Text | null) {
      rg.selectNodeContents(n);
      const nr = [...rg.getClientRects()].filter((r) => r.width > 0);
      if (!nr.some((r) => r.left >= edge)) continue;
      let lo = 0;
      let hi = n.data.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        rg.setStart(n, mid);
        rg.setEnd(n, mid + 1);
        // a soft hyphen's box is empty but still placed: count it by where it is, or the search
        // isn't ordered and can land a page late
        // 2.2.9.12: the first letter after a hyphenated line end also gets a box for the hyphen,
        // back on the line before; any box past the edge puts it on the next page
        const rs = [...rg.getClientRects()];
        if (!rs.length) rs.push(rg.getBoundingClientRect());
        if (rs.some((r) => r.left >= edge)) hi = mid;
        else lo = mid + 1;
      }
      cut = { node: n, i: lo };
    }
    if (cut) {
      rg.setStart(el, 0);
      rg.setEnd(cut.node, cut.i);
    }
    if (!cut || !rg.toString().trim()) {
      el = next;
      continue;
    }
    const sg = (cut.node.parentElement as HTMLElement).closest<HTMLElement>('.sg');
    let before = 0;
    if (sg) {
      const w2 = document.createTreeWalker(sg, NodeFilter.SHOW_TEXT);
      for (let n = w2.nextNode() as Text | null; n && n !== cut.node; n = w2.nextNode() as Text | null)
        before += plainLen(n.data);
      before += plainLen(cut.node.data.slice(0, cut.i));
    }
    // a word hyphenated across the page edge moves whole to the next page (its hyphen, drawn on the
    // cut line, made that line too long and pushed it over)
    if (cut.node.data[cut.i - 1] === '\u00ad') {
      let i = cut.i;
      while (i > 0 && /[\p{L}\p{N}\u00ad'’]/u.test(cut.node.data[i - 1])) i--;
      if (i > 0) cut.i = i;
    }
    rg.setStart(cut.node, cut.i);
    rg.setEnd(el, el.childNodes.length);
    const rest = rg.extractContents();
    // the part of the run that moved keeps its place in the book
    const moved = rest.querySelector<HTMLElement>('.sg');
    if (sg && moved && moved.dataset.p === sg.dataset.p && moved.dataset.b === sg.dataset.b && moved.dataset.c === sg.dataset.c)
      moved.dataset.c = String(+sg.dataset.c! + before);
    const tail = document.createElement('p');
    tail.className = el.className;
    tail.classList.add('ni', 'sp-cont');
    tail.classList.remove('sp-first'); // small caps on the chapter's first line only
    tail.appendChild(rest);
    el.classList.add('sp-split');
    el.after(tail);
    el = tail; // it may run on into a third page
  }
}

// ---------------------------------------------------------------- keep together

/** What must share a page with the element after it: a heading (with two lines of its text), a
 * picture with the caption under it, a caption with the picture under it. */
const keepsNext = (el: Element) => {
  const next = el.nextElementSibling;
  if (!next) return false;
  if (el.matches('.sp-h, .sp-num, .sp-sub')) return true;
  if (el.matches('figure.sp-fig:not(.sp-scan):not(.sp-inl)')) return next.matches('.sp-cap');
  // a caption over its picture (one under the picture before it belongs to that one)
  if (el.matches('.sp-cap')) return next.matches('figure.sp-fig') && !el.previousElementSibling?.matches('figure.sp-fig');
  return false;
};

/**
 * 2.1.3.6: a heading left at the foot of a page, apart from its text, or a picture on one page and
 * its caption on the next (pranjal). CSS asks for it (break-after: avoid), but WebKit's columns
 * don't keep it, so: lay out, and where a run of kept elements ends a page without what follows,
 * start the run on the next page. In order, each one measured after the moves before it.
 */
export function keepTogether(host: HTMLElement, pitch: number): void {
  const h = host.getBoundingClientRect();
  const rg = range?.();
  if (!rg) return;
  const colAt = (x: number) => Math.floor((x - h.left + HANG) / pitch);
  let el = host.firstElementChild;
  while (el) {
    if (!keepsNext(el)) {
      el = el.nextElementSibling;
      continue;
    }
    const first = el as HTMLElement;
    while (el.nextElementSibling && keepsNext(el)) el = el.nextElementSibling;
    // `el`: the first element after the run; its first two lines (a picture: all of it)
    let lines: DOMRect[];
    if (el.tagName === 'FIGURE') lines = [...el.getClientRects()];
    else {
      // the rects come in reading order; a new line starts where the top or the page changes
      rg.selectNodeContents(el);
      lines = [];
      let n = 0;
      let last: DOMRect | null = null;
      for (const r of rg.getClientRects()) {
        if (r.width <= 0) continue;
        if (!last || Math.abs(r.top - last.top) > 2 || colAt(r.left) !== colAt(last.left)) n++;
        if (n > 2) break;
        lines.push(r);
        last = r;
      }
    }
    const fr = first.getClientRects()[0];
    if (fr && lines.length && !first.classList.contains('sp-break')) {
      const col = colAt(fr.left);
      const apart = lines.some((r) => colAt(r.left) !== col);
      // already at the top of its page (nothing before it there): moving it would leave a blank page
      const before = first.previousElementSibling?.getClientRects();
      const atTop = !before?.length || colAt(before[before.length - 1].left) !== col;

      const fig = first.tagName === 'FIGURE';
      if (apart && !atTop && !(fig && shrinkToFit(first, el as HTMLElement, fr.top, h, colAt))) first.classList.add('sp-kb');
      // a picture moved whole to the next page with its caption, leaving room on the page before:
      // a little smaller, both fit there
      if (fig && !apart && atTop && before?.length) {
        const pr = before[before.length - 1];
        if (colAt(pr.left) === col - 1) {
          // margins between siblings collapse into the larger
          const gap = Math.max(
            parseFloat(getComputedStyle(first).marginTop),
            parseFloat(getComputedStyle(first.previousElementSibling!).marginBottom),
          );
          shrinkToFit(first, el as HTMLElement, pr.bottom + gap, h, colAt);
        }
      }
    }
    el = el.nextElementSibling;
  }
}

/** About how much of a page's width its text takes. */
const TEXT_SHARE = 0.75;

/** Least a picture shrinks to keep its caption on its page, rather than move to the next. */
const MIN_SHRINK = 0.6;

/** 2.1.3.6: a picture whose caption doesn't fit under it on this page: make it a little smaller
 * so both fit (pranjal's page 77: two pictures with captions, and only one fitted). */
function shrinkToFit(fig: HTMLElement, cap: HTMLElement, top: number, h: DOMRect, colAt: (x: number) => number): boolean {
  const fr = fig.getBoundingClientRect();
  const cs = getComputedStyle(cap);
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
  const rg = document.createRange();
  rg.selectNodeContents(cap);
  const tops = new Set([...rg.getClientRects()].filter((r) => r.width > 0).map((r) => `${colAt(r.left)}:${Math.round(r.top)}`));
  // the picture's bottom margin and the caption's top one collapse into the larger
  const capH = tops.size * lh + Math.max(parseFloat(cs.marginTop), parseFloat(getComputedStyle(fig).marginBottom)) + 2;
  const room = h.top + h.height - top - capH;
  if (room < fr.height * MIN_SHRINK) return false;
  const k = Math.min(1, room / fr.height);
  fig.style.width = `${Math.floor(fr.width * k)}px`;
  fig.style.height = `${Math.floor(fr.height * k)}px`;
  return true;
}

// ---------------------------------------------------------------- measuring

/** Every marked element in document order. */
export const marks = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[data-p]')];
export const posOf = (el: HTMLElement): Pos => ({ page: +el.dataset.p!, b: +el.dataset.b!, c: +el.dataset.c! });

/** Column index (from the host's left) of a client rect. */
const colOf = (host: DOMRect, r: DOMRect, pitch: number) => Math.floor((r.left - host.left + HANG) / pitch);

/** How many columns the section's content fills. */
export function columnCount(host: HTMLElement, pitch: number): number {
  const h = host.getBoundingClientRect();
  let right = 0;
  // the last piece's last line (the end mark can spill alone into an empty column)
  const last = host.querySelector('.sp-end')?.previousElementSibling;
  if (last) for (const r of last.getClientRects()) if (r.width > 0) right = Math.max(right, colOf(h, r, pitch) + 1);
  return Math.max(1, right);
}

/** The text node and offset where `el` (a mark) has its `c`-th character from the mark's start. */
function caretIn(el: HTMLElement, off: number): { node: Text; i: number } | null {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n = walker.nextNode() as Text | null;
  let last: Text | null = null;
  while (n) {
    const len = plainLen(n.data);
    if (off < len) return { node: n, i: rawIndex(n.data, off) };
    off -= len;
    last = n;
    n = walker.nextNode() as Text | null;
  }
  return last ? { node: last, i: Math.max(0, last.data.length - 1) } : null;
}

const range = document.createRange?.bind(document);

/** The column holding `p` (or the place just after it, if it isn't laid out here). -1 if before all. */
export function columnOfPos(host: HTMLElement, p: Pos, pitch: number): number {
  const list = marks(host);
  if (!list.length) return 0;
  const h = host.getBoundingClientRect();
  // the last mark at or before p
  let best = -1;
  for (let i = 0; i < list.length; i++) if (cmpPos(posOf(list[i]), p) <= 0) best = i;
  if (best < 0) return -1;
  const el = list[best];
  const at = posOf(el);
  if (el.tagName === 'FIGURE' || at.page !== p.page || at.b !== p.b) {
    const r = el.getClientRects()[0];
    // past this mark's end: the next mark's column
    if (at.page !== p.page || at.b !== p.b) {
      const nx = list[best + 1];
      const rr = nx?.getClientRects()[0] ?? el.getClientRects()[el.getClientRects().length - 1];
      return rr ? colOf(h, rr, pitch) : 0;
    }
    return r ? colOf(h, r, pitch) : 0;
  }
  const car = caretIn(el, p.c - at.c);
  if (!car || !range) return colOf(h, el.getClientRects()[0], pitch);
  const rg = range();
  rg.setStart(car.node, car.i);
  rg.setEnd(car.node, Math.min(car.node.data.length, car.i + 1));
  const r = rg.getClientRects()[0] ?? el.getClientRects()[0];
  return r ? colOf(h, r, pitch) : 0;
}

/** 2.5.3: the first and last columns holding PDF page `page`'s text in this section (the next
 * page's first column when the page has no text here), or null when nothing is at or after it. */
export function pageColumns(host: HTMLElement, page: number, pitch: number): [number, number] | null {
  const h = host.getBoundingClientRect();
  let lo = Infinity;
  let hi = -Infinity;
  let next: HTMLElement | undefined;
  for (const el of marks(host)) {
    const p = +el.dataset.p!;
    if (p > page) {
      next ??= el;
      continue;
    }
    if (p !== page) continue;
    for (const r of el.getClientRects()) {
      if (r.width <= 0) continue;
      const c = colOf(h, r, pitch);
      lo = Math.min(lo, c);
      hi = Math.max(hi, c);
    }
  }
  if (lo <= hi) return [lo, hi];
  const r = next?.getClientRects()[0];
  if (!r) return null;
  const c = colOf(h, r, pitch);
  return [c, c];
}

/** True when `p` is the first thing in its column (nothing of the section above it there). */
export function atColumnTop(host: HTMLElement, p: Pos): boolean {
  const list = marks(host);
  const h = host.getBoundingClientRect();
  const i = list.findIndex((el) => cmpPos(posOf(el), p) >= 0);
  if (i < 0) return false;
  const r = list[i].getClientRects()[0];
  return !!r && r.top - h.top < 4;
}

/** The place at the top of column `col`: the first character laid out there. */
export function posAtColumn(host: HTMLElement, col: number, pitch: number): Pos | null {
  const h = host.getBoundingClientRect();
  const left = h.left + col * pitch - HANG;
  const right = left + pitch;
  for (const el of marks(host)) {
    const rects = [...el.getClientRects()];
    const inCol = rects.filter((r) => r.left >= left && r.left < right);
    if (!inCol.length) continue;
    const at = posOf(el);
    // the whole mark starts in this column
    if (rects[0].left >= left || el.tagName === 'FIGURE') return at;
    // it runs in from the column before: find the first character here
    if (!range) return at;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let off = 0;
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      const rg = range();
      rg.selectNodeContents(n);
      const nr = [...rg.getClientRects()];
      if (!nr.some((r) => r.left >= left && r.left < right)) {
        if (nr.length && nr[nr.length - 1].left >= right) return { ...at, c: at.c + off };
        off += plainLen(n.data);
        continue;
      }
      // binary search for the first character whose box is in this column
      let lo = 0;
      let hi = n.data.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        rg.setStart(n, mid);
        rg.setEnd(n, mid + 1);
        const r = rg.getClientRects()[0];
        if (r && r.left >= left) hi = mid;
        else lo = mid + 1;
      }
      return { ...at, c: at.c + off + plainLen(n.data.slice(0, lo)) };
    }
    return at;
  }
  return null;
}

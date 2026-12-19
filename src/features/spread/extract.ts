/**
 * 2.1 Spread mode: one PDF page's text layer rebuilt as book blocks (paragraphs, headings,
 * notes, figures), in reading order. Pure geometry on pdf.js's text items and operator list, so it
 * runs in a render worker (fonts are known there) or on the main thread, and in Node for tests.
 *
 * Coordinates are the page at scale 1, y down (pdf.js viewport space). Block positions are
 * fractions of the page (0 = top edge, 1 = bottom), the same as a ClipRange's BookPoint.y, so a
 * place in Spread maps to the same place in Classic.
 */
import type { PDFPageProxy } from '../../lib/pdfjs';
import type { ScanInfo } from './scan';
import { repairText } from './ligatures';
import { bookBody, bookKeepsHyphen, isRepeat, isUrl } from './vocab';
import { OPS, mul, type Matrix, type OpList } from '../../lib/ops';

export interface Run {
  t: string;
  /** italic */
  i?: 1;
  /** bold */
  b?: 1;
  /** superscript (footnote marks) */
  sup?: 1;
  /** 2.1.2.1: a picture set in the line (an emoji), its text one U+FFFC: the region of the page
   * as fractions, and its height in ems of the line's text */
  img?: [number, number, number, number, number];
}

export interface TextBlock {
  k: 'p' | 'h' | 'note' | 'cap';
  runs: Run[];
  /** top of the first line and bottom of the last, as page fractions */
  y0: number;
  y1: number;
  /** heading level 1–3 */
  level?: number;
  /** the first line was indented (a new paragraph, not one carried over from the page before) */
  indent?: boolean;
  /** centred on its own line(s): scene breaks, epigraphs, titles */
  center?: boolean;
  /** the last line is full or ends mid-sentence: the paragraph may carry on in the next column or page */
  open?: boolean;
  /** text size relative to the page's body text */
  rel?: number;
  /** 2.1.2.1: a chapter's number, set above its title */
  num?: 1;
  /** a short rule is drawn under it */
  rule?: 1;
  /** 2.4.5.3: its PDF lines, three numbers each: the character (in the block's text) the line starts
   * at, and its top and foot as page fractions. Clip Mode in Spread cuts whole PDF lines from them. */
  ln?: number[];
  /** 2.5, EPUB: a line of verse or an address (a <br> ended the one before): no indent, no gap */
  line?: 1;
}
export interface FigureBlock {
  k: 'fig';
  /** 2.5, EPUB: the picture's path in the book, drawn as it is (not a crop of a page) */
  src?: string;
  /** 2.5, EPUB: its size in pixels, known once loaded (EpubBook.size) */
  iw?: number;
  ih?: number;
  /** the region of the page, as fractions */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 2.5.5.2: half of a picture across a page break: it runs on to the next page (`on`, cut at
   * y1) or carries on from the page before (`from`, cut at y0); typeset joins the halves */
  on?: 1;
  from?: 1;
}
export type Block = TextBlock | FigureBlock;

export interface PageFlow {
  page: number;
  /** body text size, points */
  body?: number;
  /** page size at scale 1 */
  width?: number;
  height?: number;
  /** a page without text: where its content is and where it may be cut */
  scan?: ScanInfo;
  blocks: Block[];
  /** no usable text layer: a scan or a picture (see scan.ts) */
  scanned?: boolean;
  /** a running header or footer kept back for the cross-page check (digits normalised) */
  edges?: string[];
}

/** What the extractor reads from pdf.js: text items (viewport space) and painted regions. */
export interface PageInput {
  page: number;
  width: number;
  height: number;
  items: Frag[];
  /** painted images and vector paths (viewport space) */
  marks: Rect[];
  /** page area covered by images, 0..1 */
  imageCover: number;
}
export interface Frag {
  str: string;
  x0: number;
  x1: number;
  /** baseline */
  base: number;
  size: number;
  i?: boolean;
  b?: boolean;
  math?: boolean;
  /** an inline picture (see Run.img) */
  img?: Run['img'];
}
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 2.5.5.1: a painted image (not a drawn path) */
  img?: boolean;
  /** 2.5.5.2: an image's clip (the region the page lets it show in), viewport space */
  clip?: Rect;
}

// ---------------------------------------------------------------- gathering (pdf.js side)

type M = Matrix;
const apply = (m: M, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
function boxOf(m: M, x0: number, y0: number, x1: number, y1: number): Rect {
  const pts = [apply(m, x0, y0), apply(m, x1, y0), apply(m, x0, y1), apply(m, x1, y1)];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const { SAVE, RESTORE, TRANSFORM, FILL_RGB, FORM_BEGIN, FORM_END, GROUP_BEGIN, GROUP_END, ANNOT_BEGIN, ANNOT_END } = OPS;
const { IMAGE, INLINE_IMAGE, IMAGE_REPEAT, PATH, CLIP, EO_CLIP, SHADING } = OPS;
const PAINT = new Set([20, 21, 22, 23, 24, 25, 26, 27]);
const FILL_ONLY = new Set([22, 23]);

/** Images and drawn paths, in viewport space. White fills (paper, boxes behind text) don't count. */
export function marksFrom(ops: OpList, vt: M, pageArea: number): { marks: Rect[]; imageCover: number } {
  const marks: Rect[] = [];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  let fill = '#000000';
  // 2.5.5.2: the clip in force (a box: what a path's bounds allow), and whether the next path sets it
  let clip: Rect | undefined;
  let clipping = false;
  const stack: Array<[M, string, Rect | undefined]> = [];
  let annot = 0;
  let cover = 0;
  const { fnArray, argsArray } = ops;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[] | null;
    switch (fn) {
      case SAVE:
      case GROUP_BEGIN:
      case ANNOT_BEGIN:
        stack.push([ctm, fill, clip]);
        if (fn === ANNOT_BEGIN) annot++;
        break;
      case RESTORE:
      case GROUP_END:
      case FORM_END:
      case ANNOT_END: {
        const s = stack.pop();
        if (s) [ctm, fill, clip] = s;
        if (fn === ANNOT_END) annot = Math.max(0, annot - 1);
        break;
      }
      case TRANSFORM:
        if (args) ctm = mul(ctm, args as number[]);
        break;
      case FORM_BEGIN: {
        stack.push([ctm, fill, clip]);
        const m = args?.[0] as number[] | null | undefined;
        if (m && m.length === 6) ctm = mul(ctm, m);
        break;
      }
      case FILL_RGB:
        if (typeof args?.[0] === 'string') fill = (args[0] as string).toLowerCase();
        break;
      case IMAGE:
      case INLINE_IMAGE: {
        if (annot) break;
        const r = boxOf(mul(vt, ctm), 0, 0, 1, 1);
        cover += ((r.x1 - r.x0) * (r.y1 - r.y0)) / pageArea;
        marks.push({ ...r, img: true, ...(clip && { clip }) });
        break;
      }
      case IMAGE_REPEAT: {
        if (annot || !args) break;
        const [, sx, sy, pos] = args as [unknown, number, number, ArrayLike<number>];
        for (let k = 0; k + 1 < pos.length; k += 2)
          marks.push({ ...boxOf(mul(vt, mul(ctm, [sx, 0, 0, sy, pos[k], pos[k + 1]])), 0, 0, 1, 1), img: true });
        break;
      }
      case CLIP:
      case EO_CLIP:
        clipping = true;
        break;
      case PATH: {
        if (annot || !args) break;
        const op = args[0] as number;
        const mm = args[2] as ArrayLike<number> | null;
        if (clipping && mm && mm.length >= 4 && isFinite(mm[0])) {
          // pdf.js puts the clip op before the path it clips to
          const b = boxOf(mul(vt, ctm), mm[0], mm[1], mm[2], mm[3]);
          clip = clip
            ? {
                x0: Math.max(clip.x0, b.x0),
                y0: Math.max(clip.y0, b.y0),
                x1: Math.min(clip.x1, b.x1),
                y1: Math.min(clip.y1, b.y1),
              }
            : b;
        }
        clipping = false;
        if (!PAINT.has(op) || !mm || mm.length < 4 || !isFinite(mm[0])) break;
        if (FILL_ONLY.has(op) && (fill === '#ffffff' || fill === '#fff')) break;
        marks.push(boxOf(mul(vt, ctm), mm[0], mm[1], mm[2], mm[3]));
        break;
      }
      case SHADING:
        break;
    }
  }
  return { marks, imageCover: Math.min(1, cover) };
}

// ---------------------------------------------------------------- ligatures and hyphens

/** Prefixes that make a real compound (self-serving), so their line-end hyphen stays. */
const COMPOUND =
  /(^|[^a-zà-ÿ])(self|well|ill|all|half|cross|quasi|vice|great|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)$/i;
const NOT_COMPOUND = /^(ish|less|ness|ly|er|est|ed|ing|s)\b/i;
/** 2.1.2.2: what the rest of the page says about a word broken at a line end. */
export interface PageWords {
  /** every word set whole on the page (lowercase), not counting a line's last word before its hyphen */
  whole: Set<string>;
  /** hyphenated pairs set mid-line ("twitter-deal"), lowercase */
  pairs: Set<string>;
  /** capitalised words set whole on the page, as written ("Twitter") */
  names: Set<string>;
}
const WORD = /\p{L}+(?:['’]\p{L}+)*/gu;
export function pageWords(texts: string[]): PageWords {
  const out: PageWords = { whole: new Set(), pairs: new Set(), names: new Set() };
  for (const t0 of texts) {
    const t = t0.replace(/\p{L}+[-\u00ad]$/u, ''); // the broken word at the line end
    for (const m of t.matchAll(/(\p{L}+)-(\p{L}+)/gu)) out.pairs.add(`${m[1]}-${m[2]}`.toLowerCase());
    for (const m of t.matchAll(WORD)) {
      out.whole.add(m[0].toLowerCase());
      if (/^\p{Lu}\p{Ll}/u.test(m[0])) out.names.add(m[0]);
    }
  }
  return out;
}

/** Whether a line ending in `left` (with its hyphen) joined to `right` keeps the hyphen. Any
 * script with letters (2.1.2.3); the book's own words decide first, then the page's, then the
 * prefix list (self-, well-). */
export function keepsHyphen(left: string, right: string, page?: PageWords): boolean {
  if (!/\p{L}-$/u.test(left) || !/^\p{L}/u.test(right)) return /-$/.test(left);
  if (/^\p{Lu}/u.test(right)) return true;
  const a = left.slice(0, -1).match(/\p{L}+$/u)![0];
  const b = right.match(/^\p{L}+/u)![0];
  const fromBook = bookKeepsHyphen(a, b);
  if (fromBook !== null) return fromBook;
  if (page) {
    // the page sets the word whole elsewhere: a break; with its hyphen mid-line: a compound
    if (page.whole.has((a + b).toLowerCase())) return false;
    if (page.pairs.has(`${a}-${b}`.toLowerCase())) return true;
    // a name the page sets whole, then a word: Twitter-|deal, Tesla-|like (but Ange-|les)
    if (/^\p{Lu}/u.test(a) && a.length >= 3 && b.length >= 3 && page.names.has(a) && !NOT_COMPOUND.test(b)) return true;
  }
  return COMPOUND.test(left.slice(0, -1)) && !NOT_COMPOUND.test(right);
}

const MATH_FONT = /CMMI|CMSY|CMEX|MSAM|MSBM|Math|Symbol|STIX|Cambria.?Math|rsfs|esint|wasy/i;
const ITALIC_FONT = /Italic|Oblique|-It\b|-It[A-Z]|Ital|-BI\b|MI\b/;
const BOLD_FONT = /Bold|Black|Heavy|Semibold|SemiBold|Demi|-Bd|-BI\b|Medi/;

/** Reads a page from pdf.js: text items, font styles and painted regions. */
export async function readPage(p: PDFPageProxy): Promise<PageInput> {
  const vp = p.getViewport({ scale: 1 });
  const vt = vp.transform as M;
  const [content, ops] = await Promise.all([p.getTextContent(), p.getOperatorList().catch(() => null)]);
  const names = new Map<string, string>();
  const objs = (p as unknown as { commonObjs: { get(id: string): unknown; has?(id: string): boolean } }).commonObjs;
  const fontName = (id: string) => {
    let n = names.get(id);
    if (n !== undefined) return n;
    n = '';
    try {
      if (!objs.has || objs.has(id)) n = ((objs.get(id) as { name?: string } | null)?.name ?? '') as string;
    } catch {
      /* not loaded */
    }
    names.set(id, n);
    return n;
  };
  const textItems = content.items.filter((it): it is Extract<typeof it, { str: string }> => 'str' in it);
  const { strs, join } = repairText(
    textItems.map((it) => it.str),
    ops,
  );
  const items: Frag[] = [];
  // 2.5.5.21 (pranjal, page 608): a lost ligature's own item gives its letters to the next one
  // ("Th" + "ursday") and goes; that item kept its own start, so a gap the glyph's width opened
  // before it ("Twitter,   Thursday") and split the line in two. It starts where the glyph did.
  let hole: { x0: number; base: number; x1: number } | null = null;
  for (const [n, it] of textItems.entries()) {
    const str = strs[n];
    if (!str) {
      if (it.str.trim()) {
        const g = mul(vt, it.transform as number[]);
        const gw = it.width * (vp.width / (p.view[2] - p.view[0] || vp.width));
        hole = { x0: g[4], base: g[5], x1: g[4] + gw };
      }
      continue;
    }
    const m = mul(vt, it.transform as number[]);
    const lost = hole;
    hole = null;
    if (Math.abs(m[1]) > 0.01 * Math.abs(m[0]) || m[0] <= 0) continue; // rotated or mirrored
    const size = Math.hypot(m[2], m[3]);
    if (!(size > 1)) continue;
    const name = fontName(it.fontName);
    const w = it.width * (vp.width / (p.view[2] - p.view[0] || vp.width));
    const x1 = m[4] + (it.width ? w : it.str.length * size * 0.5);
    const last = items[items.length - 1];
    if (join[n] && last && Math.abs(last.base - m[5]) < size * 0.3) {
      // the rest of a word pdf.js split at a lost ligature
      last.str += str;
      last.x1 = Math.max(last.x1, x1);
      continue;
    }
    const fills = lost && Math.abs(lost.base - m[5]) < size * 0.3 && m[4] >= lost.x0 && m[4] - lost.x1 < size * 0.5;
    items.push({
      str,
      x0: fills ? lost.x0 : m[4],
      x1,
      base: m[5],
      size,
      i: ITALIC_FONT.test(name) || undefined,
      b: BOLD_FONT.test(name) || undefined,
      math: MATH_FONT.test(name) || undefined,
    });
  }
  const area = vp.width * vp.height;
  const { marks, imageCover } = ops ? marksFrom(ops, vt, area) : { marks: [], imageCover: 0 };
  return { page: p.pageNumber, width: vp.width, height: vp.height, items, marks, imageCover };
}

// ---------------------------------------------------------------- layout analysis (pure)

interface Line {
  frags: Frag[];
  x0: number;
  x1: number;
  base: number;
  size: number;
  top: number;
  bottom: number;
  text: string;
  /** 0 = spans the page, 1 = left column, 2 = right column */
  col: number;
  fig?: boolean;
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const pct = (a: number[], q: number) => {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * q)))];
};

/** Fragments into lines: same baseline (superscripts join the line they sit on), split at wide gaps. */
function buildLines(frags: Frag[]): Line[] {
  const sorted = frags.filter((f) => f.str.trim() || f.str === ' ').sort((a, b) => a.base - b.base || a.x0 - b.x0);
  const rows: Frag[][] = [];
  for (const f of sorted) {
    if (!f.str.trim()) continue;
    const row = rows[rows.length - 1];
    if (row) {
      const big = row.reduce((s, g) => Math.max(s, g.size), 0);
      const base = row.find((g) => g.size === big)!.base;
      const near = Math.abs(f.base - base) < 0.3 * Math.max(big, f.size) && Math.abs(f.size - big) < big * 0.15;
      // a superscript: smaller, raised, within the line's height
      const sup = f.size < big * 0.85 && f.base < base && base - f.base < big * 0.85;
      if (near || sup) {
        row.push(f);
        continue;
      }
    }
    rows.push([f]);
  }
  // a row of superscripts sorts just above its line (subscripts just below): put it back in
  const big = (r: Frag[]) => r.reduce((s, g) => Math.max(s, g.size), 0);
  const baseOf = (r: Frag[]) => r.find((g) => g.size === big(r))!.base;
  const xr = (r: Frag[]) => [Math.min(...r.map((g) => g.x0)), Math.max(...r.map((g) => g.x1))];
  for (let k = 0; k < rows.length; k++) {
    const a = rows[k];
    const [ax0, ax1] = xr(a);
    for (let j = Math.max(0, k - 4); j < Math.min(rows.length, k + 5); j++) {
      const b = rows[j];
      if (j === k || big(a) >= big(b) * 0.85) continue;
      const [bx0, bx1] = xr(b);
      const d = baseOf(b) - baseOf(a); // > 0: a sits above b
      const fits = ax0 >= bx0 - big(b) && ax1 <= bx1 + big(b);
      if (fits && ((d > 0 && d < big(b) * 0.85) || (d < 0 && -d < big(b) * 0.45))) {
        b.push(...a);
        rows.splice(k, 1);
        k--;
        break;
      }
    }
  }
  const lines: Line[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x0 - b.x0);
    let cur: Frag[] = [];
    const flush = () => {
      if (cur.length) lines.push(makeLine(cur));
      cur = [];
    };
    for (const f of row) {
      const prev = cur[cur.length - 1];
      if (prev && f.x0 - prev.x1 > 1.2 * Math.max(prev.size, f.size)) flush();
      cur.push(f);
    }
    flush();
  }
  return lines;
}

function makeLine(frags: Frag[]): Line {
  const size = frags.reduce((s, f) => (f.str.trim().length > 1 ? Math.max(s, f.size) : s), 0) || frags[0].size;
  const main = frags.find((f) => f.size === size) ?? frags[0];
  let text = '';
  let prev: Frag | null = null;
  for (const f of frags) {
    if (prev && f.x0 - prev.x1 > 0.12 * size && !/\s$/.test(text) && !/^\s/.test(f.str)) text += ' ';
    text += f.str;
    prev = f;
  }
  return {
    frags,
    x0: frags[0].x0,
    x1: Math.max(...frags.map((f) => f.x1)),
    base: main.base,
    size,
    top: Math.min(...frags.map((f) => f.base - f.size * 0.8)),
    bottom: Math.max(...frags.map((f) => f.base + f.size * 0.22)),
    text: text.replace(/\s+/g, ' ').trim(),
    col: 0,
  };
}

const overlaps = (a: Rect, b: Rect, pad = 0) => a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;
const union = (a: Rect, b: Rect): Rect => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});
const lineRect = (l: Line): Rect => ({ x0: l.x0, y0: l.top, x1: l.x1, y1: l.bottom });

/** 2.5.5.1: more of a picture than this off the page's edge, and it crosses a page break. */
const OFF_EDGE = 20;
/**
 * 2.5.5.2 (pranjal: page 611's photo still clipped; he sent the pages). A book made from an ebook
 * draws a picture that crosses a page break on both pages, each time whole, and clips it to the
 * page's text area, which is where the break falls. 2.5.5.1 drew it whole from the page it started
 * on, past that page's edge, but the clip left only that page's half there: the photo stopped at
 * the break. Each page now gives what it shows of the picture (its half, cut where the clip cuts
 * it), marked as running on (`on`) or carried over (`from`), and typeset joins the halves into one
 * picture (book.ts). Says which way an image runs past the page: 1 over the top, 2 past the foot.
 */
export function runsOver(r: Rect, H: number): number {
  return (r.y0 < -OFF_EDGE ? 1 : 0) | (r.y1 > H + OFF_EDGE ? 2 : 0);
}
/** What shows of an image: the page and its clip cut it. */
function shownOf(r: Rect, W: number, H: number): Rect {
  const c = r.clip;
  return {
    x0: Math.max(0, r.x0, c?.x0 ?? -Infinity),
    y0: Math.max(0, r.y0, c?.y0 ?? -Infinity),
    x1: Math.min(W, r.x1, c?.x1 ?? Infinity),
    y1: Math.min(H, r.y1, c?.y1 ?? Infinity),
    img: true,
  };
}
/** `photo`: only images in it (2.5.5.21: a caption under a photo stays text) */
type FigRect = Rect & { runs?: number; photo?: boolean };

/** Clusters drawn marks into figure regions and takes in the labels that sit inside them. */
function figures(input: PageInput, lines: Line[], body: number): FigRect[] {
  const { width: W, height: H } = input;
  // 2.5.5.2: a picture across a page break counts by its half on this page
  const marks = input.marks.map((r): FigRect => {
    const runs = r.img ? runsOver(r, H) : 0;
    return runs ? { ...shownOf(r, W, H), runs, photo: true } : r.img ? { ...r, photo: true } : r;
  });
  let rects = marks.filter((r) => {
    const w = r.x1 - r.x0;
    const h = r.y1 - r.y0;
    if (r.x1 < 0 || r.y1 < 0 || r.x0 > W || r.y0 > H) return false;
    // a page background or frame. 2.5.5.1: a photo counts by what shows of it on the page (one that
    // runs on over the page break was dropped whole as a "background"), and only when it fills the page
    const shown = (Math.min(W, r.x1) - Math.max(0, r.x0)) * (Math.min(H, r.y1) - Math.max(0, r.y0));
    if (r.img ? shown > 0.9 * W * H : w * h > 0.6 * W * H) return false;
    if (r.runs) return w > 0.5 && h > 0.5; // a half the clip hides entirely is nothing
    return w > 0.5 || h > 0.5;
  });
  // table rules: thin lines stacked over the same span belong to one table
  const isRule = (r: Rect) => r.y1 - r.y0 < 2 && r.x1 - r.x0 > body * 4;
  const rules = rects.filter(isRule);
  rects = rects.filter((r) => !isRule(r));
  for (const r of rules) {
    const mate = rules.find(
      (o) =>
        o !== r &&
        Math.abs(o.y0 - r.y0) < body * 8 &&
        Math.min(o.x1, r.x1) - Math.max(o.x0, r.x0) > 0.8 * Math.min(o.x1 - o.x0, r.x1 - r.x0),
    );
    if (mate) rects.push(union(r, mate));
  }
  // rows of cells: three or more pieces on one baseline, two rows running
  const rows = new Map<number, Line[]>();
  for (const l of lines) {
    const key = [...rows.keys()].find((b) => Math.abs(b - l.base) < l.size * 0.3);
    if (key === undefined) rows.set(l.base, [l]);
    else rows.get(key)!.push(l);
  }
  const grid = [...rows.entries()]
    .filter(([, ls]) => ls.length >= 3 && ls.every((l) => l.text.length < 40))
    .sort((a, b) => a[0] - b[0]);
  for (let k = 1; k < grid.length; k++) {
    const [b0, r0] = grid[k - 1];
    const [b1, r1] = grid[k];
    if (b1 - b0 < body * 3) rects.push([...r0, ...r1].map(lineRect).reduce(union));
  }
  // merge marks that touch or nearly touch. 2.5.5.2: a half of a picture across a page break takes
  // in only what's drawn on it (a frame), not the next picture down, so the halves still meet
  const gap = Math.max(4, body * 0.6);
  const runsOf = (r: Rect) => (r as FigRect).runs ?? 0;
  let merged = true;
  while (merged) {
    merged = false;
    const out: FigRect[] = [];
    for (const r of rects) {
      const hit = out.findIndex((o) => overlaps(o, r, runsOf(o) || runsOf(r) ? 0 : gap));
      if (hit >= 0) {
        const runs = runsOf(out[hit]) | runsOf(r);
        const photo = !!(out[hit].photo && (r as FigRect).photo);
        out[hit] = { ...union(out[hit], r), ...(runs && { runs }), ...(photo && { photo }) };
        merged = true;
      } else out.push(r);
    }
    rects = out;
  }
  // big enough to be a figure (a lone rule or underline isn't); a half of a picture always is
  rects = rects.filter((r) => runsOf(r) || (r.x1 - r.x0 > body * 2 && r.y1 - r.y0 > body * 1.2));
  // a box behind running text (a callout) is text, not a figure
  rects = rects.filter((r) => {
    const inside = lines.filter((l) => l.top >= r.y0 - 2 && l.bottom <= r.y1 + 2 && l.x0 >= r.x0 - 2 && l.x1 <= r.x1 + 2);
    const prose = inside.filter((l) => Math.abs(l.size - body) < body * 0.12 && l.x1 - l.x0 > 0.6 * (r.x1 - r.x0));
    return prose.length < 3;
  });
  // labels: lines inside a region, or small lines hugging it, belong to the picture
  let grew = true;
  while (grew) {
    grew = false;
    for (const l of lines) {
      if (l.fig) continue;
      const lr = lineRect(l);
      for (let k = 0; k < rects.length; k++) {
        const r = rects[k];
        const within = lr.x0 >= r.x0 - 4 && lr.x1 <= r.x1 + 4 && lr.y0 >= r.y0 - 4 && lr.y1 <= r.y1 + 4;
        // 2.5.5.2 / 2.5.5.21: small lines hug a chart or drawing (its labels), not a photo: a photo's
        // caption stays text, not a picture of words in the PDF's font (pranjal, page 617)
        const hugging =
          !(r as FigRect).runs &&
          !(r as FigRect).photo &&
          l.size < body * 0.85 &&
          overlaps(r, lr, l.size * 1.2) &&
          !/^(fig(ure)?|table|tab)\.?\s*\d/i.test(l.text);
        if (within || hugging) {
          l.fig = true;
          rects[k] = {
            ...union(r, lr),
            ...((r as FigRect).runs && { runs: (r as FigRect).runs }),
            ...((r as FigRect).photo && { photo: true }),
          };
          grew = true;
          break;
        }
      }
    }
  }
  return rects;
}

/** 2.1.3.6: fewer body-size characters than this and a page can't tell its own body size. */
const SPARSE_CHARS = 600;
const FIG_LABEL = /^(fig(ure)?|table|tab|chart|plate)\.?\s*[\dIVX]/i;
const NUMBERISH = /^(page\s+)?[\divxlc]+(\s*(of|\/)\s*\d+)?$/i;
const TERMINAL = /[.!?:;"”’»)\]]$|[.!?]['"”’]?$/;

/**
 * 2.1.2.1: pictures set in a line of text (an emoji in a quoted text message). Too small to be a
 * figure, they were dropped, and the gap they left split the line, so the text after them
 * started a new paragraph. A small cluster of marks, about a line high, on the baseline of text
 * beside it, becomes a fragment of that line.
 */
export function inlinePictures(input: PageInput): { frags: Frag[]; rest: Rect[] } {
  const { width: W, height: H, items, marks } = input;
  const sizes = items.filter((f) => f.str.trim()).map((f) => f.size);
  const sz = median(sizes);
  if (!sz || !marks.length) return { frags: [], rest: marks };
  const small = (r: Rect) => r.y1 - r.y0 > sz * 0.4 && r.y1 - r.y0 < sz * 1.9 && r.x1 - r.x0 < sz * 2;
  // clusters of small marks that touch (an emoji may be drawn as many paths)
  const groups: Array<{ r: Rect; of: Rect[] }> = [];
  for (const m of marks) {
    if (!small(m)) continue;
    const g = groups.find((o) => overlaps(o.r, m, sz * 0.15));
    if (g) {
      g.r = union(g.r, m);
      g.of.push(m);
    } else groups.push({ r: m, of: [m] });
  }
  const frags: Frag[] = [];
  const used = new Set<Rect>();
  for (const { r, of } of groups) {
    const h = r.y1 - r.y0;
    if (h < sz * 0.5 || h > sz * 1.9 || r.x1 - r.x0 > sz * 8) continue;
    // text on the same line, just before or just after it
    const mate = items.find(
      (f) =>
        f.str.trim() &&
        Math.abs(f.size - sz) < sz * 0.4 &&
        f.base > r.y0 + h * 0.4 &&
        f.base < r.y1 + f.size * 0.45 &&
        (Math.abs(f.x1 - r.x0) < f.size * 1.5 || Math.abs(r.x1 - f.x0) < f.size * 1.5),
    );
    if (!mate) continue;
    // nothing big drawn around it (it's not a corner of a figure)
    if (marks.some((m) => !of.includes(m) && !small(m) && overlaps(m, r, sz * 0.3) && m.y1 - m.y0 > 2)) continue;
    of.forEach((m) => used.add(m));
    frags.push({
      str: '\ufffc',
      x0: r.x0,
      x1: r.x1,
      base: mate.base,
      size: mate.size,
      img: [clamp01(r.x0 / W), clamp01(r.y0 / H), clamp01(r.x1 / W), clamp01(r.y1 / H), Math.round((h / mate.size) * 100) / 100],
    });
  }
  return { frags, rest: used.size ? marks.filter((m) => !used.has(m)) : marks };
}

/** The whole analysis: lines, figures, columns, reading order, then blocks. */
export function analyse(input: PageInput): PageFlow {
  const { page, width: W, height: H } = input;
  const chars = input.items.reduce((s, f) => s + f.str.trim().length, 0);
  // 2.5.5.2: a page of just a photo that crosses a page break isn't a scan: its half is joined to
  // the other page's (page 611 went to the scan path and kept only its half, cut into strips)
  const halfPic = input.marks.some((r) => r.img && runsOver(r, H));
  // 2.5.5.21 (pranjal, page 617): a photo with a short caption isn't a scan either. Taken for one
  // (images over 30% of the page), it was trimmed by ink, and a dark photo's columns passed for a
  // scanner's spine shadow: its right side was cut off and the caption, drawn in the crop, sat off
  // centre. A scan is a page image: no text and most of the page, or a little text over all of it.
  const shown = (r: Rect) =>
    Math.max(0, Math.min(W, r.x1) - Math.max(0, r.x0)) * Math.max(0, Math.min(H, r.y1) - Math.max(0, r.y0));
  const picture = input.marks.some((r) => r.img && shown(r) > 0.02 * W * H);
  const scan = chars < 8 ? input.imageCover > 0.6 || !picture : input.imageCover > 0.9;
  if (chars < 40 && scan && !halfPic) return { page, blocks: [], scanned: true };
  const pics = inlinePictures(input);
  if (pics.frags.length) input = { ...input, items: [...input.items, ...pics.frags], marks: pics.rest };
  // 2.1.3.6: text the book stamps on page after page (a download site's "OceanofPDF.com") isn't
  // the page's: it ran on into the caption above it. Never a title (bigger than the text).
  const bb = bookBody();
  // 2.1.3.13: a web address goes at any size: pranjal's book also sets "OceanofPDF.com" huge (and
  // unseen in Classic), which the title guard let through as a heading once its small copy went
  const stamped = (t: string, size: number) => bb > 0 && (size <= bb * 1.15 || isUrl(t)) && isRepeat(t);
  const all = buildLines(input.items);
  const lines = buildLines(input.items.filter((f) => !stamped(f.str, f.size))).filter((l) => !stamped(l.text, l.size));
  // 2.1.3.14: a page that held only the stamp is empty, not a scan. pranjal's book ends sections
  // with a page of nothing but "OceanofPDF.com"; with its text gone it went to the scan path and
  // came back as a picture of the stamp, page-wide (huge, with the PDF's link underline)
  if (!lines.length && !halfPic && !picture) return all.length ? { page, blocks: [] } : { page, blocks: [], scanned: true };

  // body text size: the size most characters are set in. 2.1.3.6: a page with little text (a
  // figure page) takes the book's: there its captions were the most characters, so they passed
  // for body text (full size, justified) and the figures were scaled up to match
  const bySize = new Map<number, number>();
  for (const l of lines) bySize.set(Math.round(l.size * 2) / 2, (bySize.get(Math.round(l.size * 2) / 2) ?? 0) + l.text.length);
  const [pageBody, pageBodyChars] = [...bySize.entries()].sort((a, b) => b[1] - a[1])[0] ?? [bb || 11, 0];
  const body = bb > 0 && pageBodyChars < SPARSE_CHARS ? bb : pageBody;

  // running headers and footers: the outermost line near an edge, set apart from the rest
  const edges: string[] = [];
  const byTop = lines.slice().sort((a, b) => a.top - b.top);
  const steps = byTop
    .slice(1)
    .map((l, i) => l.base - byTop[i].base)
    .filter((d) => d > 0 && d < body * 2.5);
  const lead = median(steps) || body * 1.2;
  const dropEdge = (l: Line, other: Line | undefined, atTop: boolean) => {
    const inBand = atTop ? l.bottom < H * 0.13 : l.top > H * 0.87;
    if (!inBand) return false;
    const apart = !other || Math.abs(other.base - l.base) > lead * 1.5;
    if (!apart) return false;
    // 2.1.2.1: a chapter's number over its title isn't a page number: it's larger than the
    // text, or a title follows it
    if (atTop && /^\d{1,3}$|^[IVXLC]{1,7}$/.test(l.text) && (l.size > body * 1.1 || (other && other.size > body * 1.3)))
      return false;
    if (NUMBERISH.test(l.text) || /^\d+\s*[|·•–—-]|[|·•–—-]\s*\d+$/.test(l.text)) return true;
    // 2.1.3.6: a caption right under (or over) a picture near the page's edge isn't a footer
    const hugs = input.marks.some(
      (r) =>
        r.x1 - r.x0 > body * 4 &&
        r.x0 < l.x1 &&
        r.x1 > l.x0 &&
        (atTop ? r.y0 > l.bottom && r.y0 - l.bottom < body * 2 : r.y1 < l.top && l.top - r.y1 < body * 2),
    );
    if (hugs) return false;
    if (l.size > body * 1.1) return false; // a title
    if (l.size < body * 0.95 || l.text.length < 60) {
      edges.push(edgeKey(l.text));
      return true;
    }
    return false;
  };
  for (let pass = 0; pass < 2; pass++) {
    // two passes: a page number under a footer line, or a header over a rule and a section line
    const rest = lines.filter((l) => !(l as Line & { edge?: 1 }).edge);
    const s = rest.slice().sort((a, b) => a.top - b.top);
    if (s.length > 1 && dropEdge(s[0], s[1], true)) (s[0] as Line & { edge?: 1 }).edge = 1;
    if (s.length > 2 && dropEdge(s[s.length - 1], s[s.length - 2], false)) (s[s.length - 1] as Line & { edge?: 1 }).edge = 1;
  }
  const kept = lines.filter((l) => !(l as Line & { edge?: 1 }).edge);

  // figures and display equations
  const figs = figures(input, kept, body);
  const L = pct(
    kept.filter((l) => !l.fig).map((l) => l.x0),
    0.05,
  );
  const R = pct(
    kept.filter((l) => !l.fig).map((l) => l.x1),
    0.95,
  );
  let text = kept.filter((l) => !l.fig);

  // two columns: a gutter most lines keep clear of
  const mid = (L + R) / 2;
  const span = R - L;
  let gutter = 0;
  if (text.length > 12) {
    let best = { score: 0, g: 0 };
    for (let g = mid - span * 0.12; g <= mid + span * 0.12; g += span * 0.01) {
      const left = text.filter((l) => l.x1 < g - 2).length;
      const right = text.filter((l) => l.x0 > g + 2).length;
      const cross = text.length - left - right;
      if (left > text.length * 0.25 && right > text.length * 0.25 && cross < text.length * 0.2) {
        const score = left + right - cross * 3;
        if (score > best.score) best = { score, g };
      }
    }
    gutter = best.g;
  }
  if (gutter) for (const l of text) l.col = l.x1 < gutter - 2 ? 1 : l.x0 > gutter + 2 ? 2 : 0;

  // reading order: page-wide items cut the page into bands; in a band, the left column, then the right
  type Item = { kind: 'line'; l: Line; top: number; col: number } | { kind: 'fig'; r: Rect; top: number; col: number };
  const items: Item[] = [
    ...text.map((l) => ({ kind: 'line' as const, l, top: l.top, col: l.col })),
    ...figs.map((r) => ({
      kind: 'fig' as const,
      r,
      top: r.y0,
      col: !gutter ? 0 : r.x1 < gutter + 4 ? 1 : r.x0 > gutter - 4 ? 2 : 0,
    })),
  ].sort((a, b) => a.top - b.top);
  const order: Item[] = [];
  let band: Item[] = [];
  const flushBand = () => {
    order.push(...band.filter((i) => i.col === 1), ...band.filter((i) => i.col === 2));
    band = [];
  };
  for (const it of items) {
    if (it.col === 0) {
      flushBand();
      order.push(it);
    } else band.push(it);
  }
  flushBand();

  // column margins, for indents and short lines
  const margins = (col: number) => {
    const ls = text.filter((l) => l.col === col && Math.abs(l.size - body) < body * 0.15);
    const src = ls.length >= 3 ? ls : text.filter((l) => l.col === col);
    const left = pct(
      src.map((l) => l.x0),
      0.1,
    );
    const right = pct(
      src.map((l) => l.x1),
      0.9,
    );
    // 2.7.7.1 (pranjal, Napoleon p. 28): justified lines end together, within a fraction of a
    // letter. A body's width (14 pt) let ragged-right text pass as justified, as most of its lines
    // end that close to the edge, and then any line 2.5 letters short read as a paragraph's end
    const flush = src.filter((l) => Math.abs(l.x1 - right) < body * 0.3).length;
    // 2.5.5.21 (pranjal, page 608): a page with too little text to find its margins (a chapter's
    // opener) took them from its own few lines, so its widest centred line ("Thursday, October 27,
    // 2022") set them and wasn't centred: it came out flush left. There a line is centred when it
    // shares its middle with the page's other lines (or the page's, alone) and no line shares its left
    if (ls.length >= 3) return { left, right, justified: flush > src.length * 0.5 };
    const all = text.filter((l) => l.col === col);
    const midOf = (l: Line) => (l.x0 + l.x1) / 2;
    let mid = W / 2;
    let most = 1;
    for (const a of all) {
      const n = all.filter((o) => Math.abs(midOf(o) - midOf(a)) < body * 1.5).length;
      if (n > most) [most, mid] = [n, midOf(a)];
    }
    const centred = (l: Line) =>
      Math.abs(midOf(l) - mid) < Math.max(body, l.size) * 1.5 &&
      l.x1 - l.x0 < W * 0.8 &&
      !all.some((o) => o !== l && Math.abs(o.x0 - l.x0) < l.size * 0.5 && Math.abs(o.x1 - l.x1) > l.size);
    return { left, right, justified: flush > src.length * 0.5, centred };
  };
  const M = [margins(0), margins(1), margins(2)];
  if (!gutter) M[1] = M[2] = M[0];
  const mOf = (l: Line) => (l.col === 0 && gutter ? { left: L, right: R, justified: M[1].justified } : M[l.col]);

  // display equations: a centred line set (partly) in a maths font becomes a picture of itself
  for (const l of text) {
    const m = mOf(l);
    const mathChars = l.frags.filter((f) => f.math).reduce((s, f) => s + f.str.trim().length, 0);
    const centred =
      l.x0 - m.left > body * 2 && m.right - l.x1 > body * 2 && Math.abs(l.x0 - m.left - (m.right - l.x1)) < body * 3;
    if (mathChars > 0 && centred) {
      l.fig = true;
      const r = { x0: l.x0 - body * 0.5, y0: l.top - body * 0.35, x1: l.x1 + body * 0.5, y1: l.bottom + body * 0.35 };
      order.splice(
        order.findIndex((it) => it.kind === 'line' && it.l === l),
        1,
        { kind: 'fig', r, top: r.y0, col: l.col },
      );
    }
  }
  text = text.filter((l) => !l.fig);

  // 2.1.2.2: the page's own words, to tell a compound's line-end hyphen from a break
  const words = pageWords(text.map((l) => l.text));
  const blocks: Block[] = [];
  // `after`: the kind of block before it (2.5.5.21: a heading's subtitle, a picture's caption)
  let cur: { lines: Line[]; after?: Block['k'] } | null = null;
  // 2.1.3.6: each text block's sides, to tell a caption centred under its picture
  const sides = new Map<Block, [number, number]>();
  const end = () => {
    if (cur) {
      const b = toBlock(cur.lines, body, mOf(cur.lines[0]), H, words);
      sides.set(b, [Math.min(...cur.lines.map((l) => l.x0)), Math.max(...cur.lines.map((l) => l.x1))]);
      blocks.push(b);
    }
    cur = null;
  };
  let prev: Line | null = null;
  for (const it of order) {
    if (it.kind === 'fig') {
      end();
      const r = it.r;
      // a little air around it, but never into the text lines above and below
      const beside = text.filter((l) => l.x0 < r.x1 && l.x1 > r.x0);
      const above = Math.max(-Infinity, ...beside.filter((l) => l.top < r.y0).map((l) => l.bottom + 0.5));
      const below = Math.min(Infinity, ...beside.filter((l) => l.bottom > r.y1).map((l) => l.top - 0.5));
      // 2.5.5.2: a half of a picture across a page break is cut exactly where the page cut it, so
      // the halves meet without a seam
      const runs = (r as FigRect).runs ?? 0;
      blocks.push({
        k: 'fig',
        x0: clamp01((r.x0 - 3) / W),
        y0: clamp01(runs & 1 ? r.y0 / H : Math.max(r.y0 - 3, Math.min(r.y0, above)) / H),
        x1: clamp01((r.x1 + 3) / W),
        y1: clamp01(runs & 2 ? r.y1 / H : Math.min(r.y1 + 3, Math.max(r.y1, below)) / H),
        ...(runs & 1 && { from: 1 as const }),
        ...(runs & 2 && { on: 1 as const }),
      });
      prev = null;
      continue;
    }
    const l = it.l;
    const m = mOf(l);
    if (cur && prev) {
      const pm = mOf(prev);
      const step = l.base - prev.base;
      const jumped = l.col !== prev.col || step < 0;
      // two lines with the same start and end are one justified block (an abstract, a quote),
      // however far it's indented
      const sameShape =
        !jumped &&
        Math.abs(l.x0 - prev.x0) < l.size * 0.5 &&
        Math.abs(l.x1 - prev.x1) < l.size * 0.3 &&
        prev.x1 - prev.x0 > (m.right - m.left) * 0.4;
      const inBlock = cur.lines.length > 1 && cur.lines.every((c) => Math.abs(c.x0 - l.x0) < l.size * 0.5);
      const indented = !sameShape && !inBlock && l.x0 > m.left + l.size * 0.6 && l.x0 < m.left + l.size * 8;
      const edge = sameShape
        ? prev.x1
        : cur.lines.length > 1 && cur.lines.every((c) => Math.abs(c.x0 - l.x0) < l.size * 0.5)
          ? Math.max(...cur.lines.map((c) => c.x1))
          : pm.right;
      // a short line ends a paragraph: justified, 2.5 letters short of the edge; ragged right, where
      // any line may end that short, a third of the column
      const prevShort = prev.x1 < edge - Math.max(l.size * 2.5, pm.justified ? 0 : (pm.right - pm.left) * 0.3);
      const sizeJump = Math.abs(l.size - prev.size) > body * 0.12;
      // centred lines stand alone, unless it's an evenly indented block (an abstract, a quote)
      const centred = (isCentred(l, m) || isCentred(prev, pm)) && Math.abs(l.x0 - prev.x0) > l.size * 0.5;
      const styleJump = allBold(prev) !== allBold(l) && (allBold(prev) || allBold(l)) && prev.text.length < 90;
      // 2.5.5.21 (pranjal, page 608): but a title, subtitle or caption the book breaks over centred
      // lines is one: "Twitter," / "Thursday, October 27, 2022" came out as two, the second flush
      // left; a two-line title as two headings a page apart; a caption's second line as text. Lines
      // set alike and close, in a heading's size, or italic or bold, or a caption's (small, or right
      // under a picture). Not plain lines at the text's size (verse, an address: each its own).
      const rel = l.size / body;
      const alike =
        Math.abs(l.size - prev.size) < l.size * 0.06 && allItalic(l) === allItalic(prev) && allBold(l) === allBold(prev);
      const shown =
        rel >= 1.12 ||
        rel <= 0.92 ||
        cur.after === 'fig' ||
        ((allItalic(l) || allBold(l)) &&
          cur.lines.length < 3 &&
          cur.lines.reduce((n, c) => n + c.text.length, l.text.length) <= 100);
      const display =
        !jumped &&
        step > 0 &&
        step < Math.max(l.size, prev.size) * 1.6 &&
        isCentred(l, m) &&
        isCentred(prev, pm) &&
        alike &&
        shown;
      let brk = display ? false : sizeJump || indented || prevShort || centred || styleJump;
      if (!jumped && step > Math.max(lead, prev.size * 1.05) * 1.4) brk = true;
      // into the next column: one paragraph if the last line ran full and this one isn't indented
      if (jumped) brk = indented || prevShort || sizeJump || styleJump;
      if (brk) end();
    }
    if (!cur) cur = { lines: [], after: blocks[blocks.length - 1]?.k };
    cur.lines.push(l);
    prev = l;
  }
  end();
  markCaptionsAndNotes(blocks, W, H, body, sides);
  markSubheadings(blocks, H, body);
  markChapterNumber(blocks, input, body);
  return { page, blocks, edges, body, width: W, height: H };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
type Margins = { left: number; right: number; justified: boolean; centred?: (l: Line) => boolean };
const isCentred = (l: Line, m: Margins) =>
  m.centred
    ? m.centred(l)
    : l.x0 - m.left > l.size * 2 && m.right - l.x1 > l.size * 2 && Math.abs(l.x0 - m.left - (m.right - l.x1)) < l.size * 1.5;
const allItalic = (l: Line) => l.frags.every((f) => f.i || !f.str.trim());
const allBold = (l: Line) => l.frags.every((f) => f.b || !f.str.trim());

export const edgeKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/[^a-z#]+/g, '');

function toBlock(lines: Line[], body: number, m: Margins, H: number, words?: PageWords): TextBlock {
  const runs: Run[] = [];
  const push = (t: string, f: Frag | null, sup = false) => {
    if (!t) return;
    const last = runs[runs.length - 1];
    if (f?.img) {
      runs.push({ t: '\ufffc', img: f.img });
      if (t.startsWith(' ') && last) last.t += ' ';
      return;
    }
    if (last?.img) {
      // punctuation after the picture stays against it
      runs.push({ t: /^\s+[.,;:!?”’)\]]/.test(t) ? t.trimStart() : t });
      return;
    }
    const i = f?.i ? 1 : undefined;
    const b = f?.b ? 1 : undefined;
    const s = sup ? 1 : undefined;
    if (last && last.i === i && last.b === b && last.sup === s) last.t += t;
    else runs.push({ t, ...(i && { i }), ...(b && { b }), ...(s && { sup: s }) });
  };
  const rawLen = () => runs.reduce((n, r) => n + r.t.length, 0);
  const starts: number[] = [];
  lines.forEach((l, li) => {
    starts.push(rawLen());
    let prev: Frag | null = null;
    for (const f of l.frags) {
      const sup = f.size < l.size * 0.85 && l.base - f.base > l.size * 0.15;
      let s = f.str.replace(/\s+/g, ' ');
      if (prev && f.x0 - prev.x1 > 0.12 * l.size && !/\s$/.test(prev.str) && !/^\s/.test(s)) s = ' ' + s;
      if (!prev) s = s.trimStart();
      push(s, f, sup);
      prev = f;
    }
    if (li < lines.length - 1) {
      // join with the next line: drop a line-end hyphen before a lowercase letter
      const last = runs[runs.length - 1];
      if (!last) return;
      last.t = last.t.trimEnd();
      const next = lines[li + 1].text;
      if (/\p{L}\u00ad$/u.test(last.t) || (/\p{L}-$/u.test(last.t) && !keepsHyphen(last.t, next, words)))
        last.t = last.t.slice(0, -1);
      else if (!/[—–/]$/.test(last.t) && !/\p{L}-$/u.test(last.t)) last.t += ' '; // self-|serving, Jean-|Paul
    }
  });
  if (runs.length) runs[runs.length - 1].t = runs[runs.length - 1].t.trimEnd();
  // 2.4.5.3: each line's first character, counted as the text will be (soft hyphens dropped below)
  const raw = runs.map((r) => r.t).join('');
  const ln: number[] = [];
  lines.forEach((l, li) => {
    const at = starts[li];
    const shy = (raw.slice(0, at).match(/\u00ad/g) ?? []).length;
    ln.push(at - shy, Math.round((l.top / H) * 1e4) / 1e4, Math.round((l.bottom / H) * 1e4) / 1e4);
  });
  for (const r of runs) r.t = r.t.replace(/\u00ad/g, '');
  const size = median(lines.map((l) => l.size));
  const rel = size / body;
  const first = lines[0];
  const last = lines[lines.length - 1];
  const center =
    lines.every((l) => isCentred(l, m)) && (lines.length === 1 || lines.some((l) => Math.abs(l.x0 - lines[0].x0) > l.size * 0.5));
  const lastFull = last.x1 > m.right - last.size * 1.5;
  const textAll = lines.map((l) => l.text).join(' ');
  const bold = lines.every(allBold);
  const block: TextBlock = {
    k: 'p',
    runs,
    y0: clamp01(first.top / H),
    y1: clamp01(last.bottom / H),
    rel: Math.round(rel * 100) / 100,
    ln,
  };
  if (rel >= 1.12 || (bold && lines.length <= 2 && textAll.length < 90 && !TERMINAL.test(textAll))) {
    block.k = 'h';
    block.level = rel >= 1.6 ? 1 : rel >= 1.25 ? 2 : 3;
    if (center) block.center = true;
    return block;
  }
  if (center && lines.length <= 4) block.center = true;
  if (first.x0 > m.left + first.size * 0.6 && first.x0 < m.left + first.size * 8) block.indent = true;
  if ((lastFull && lines.length > 0) || !TERMINAL.test(last.text)) block.open = true;
  return block;
}

/** 2.1.2.1: a lone number over a title is the chapter's number (with the rule under it, if one is drawn). */
function markChapterNumber(blocks: Block[], input: PageInput, body: number) {
  const i = blocks.findIndex((b) => b.k !== 'fig');
  const b = blocks[i] as TextBlock | undefined;
  const next = blocks[i + 1];
  if (!b || !next || next.k !== 'h' || (next.level ?? 3) > 2) return;
  const t = b.runs
    .map((r) => r.t)
    .join('')
    .trim();
  if (!/^(\d{1,3}|[IVXLC]{1,7})$/.test(t)) return;
  b.k = 'h';
  b.num = 1;
  b.center = true;
  delete b.level;
  const { width: W, height: H } = input;
  const y0 = b.y1 * H;
  const y1 = next.y0 * H;
  const rule = input.marks.some(
    (m) => m.y1 - m.y0 < 3 && m.x1 - m.x0 > body * 0.8 && m.x1 - m.x0 < W * 0.5 && m.y0 > y0 - 2 && m.y1 < y1 + 2,
  );
  if (rule) b.rule = 1;
}

/**
 * Small text next to a figure (or starting "Figure 2") is a caption; small text at the foot is a
 * note. 2.1.3.6: so is a short line centred right under or over a picture at the text's own size
 * (pranjal's book sets its captions only a little smaller than the text): it was set as a
 * justified paragraph.
 */
function markCaptionsAndNotes(blocks: Block[], W: number, H: number, body: number, sides: Map<Block, [number, number]>) {
  blocks.forEach((b, i) => {
    if (b.k !== 'p') return;
    const rel = b.rel ?? 1;
    const txt = b.runs.map((r) => r.t).join('');
    const prev = blocks[i - 1];
    const next = blocks[i + 1];
    const above = prev?.k === 'fig' ? prev : null;
    const below = next?.k === 'fig' ? next : null;
    const side = sides.get(b);
    // centred on the picture, and narrower than it (a paragraph runs its full width)
    const centredOn = (f: FigureBlock | null) => {
      if (!f || !side) return false;
      const fx0 = f.x0 * W;
      const fx1 = f.x1 * W;
      return Math.abs((side[0] + side[1]) / 2 - (fx0 + fx1) / 2) < body * 1.5 && side[1] - side[0] < (fx1 - fx0) * 0.92;
    };
    const close = (above && (b.y0 - above.y1) * H < body * 2.5) || (below && (below.y0 - b.y1) * H < body * 2.5);
    if (rel <= 0.92) {
      if (FIG_LABEL.test(txt) || above || below) {
        b.k = 'cap';
        if (centredOn(above) || centredOn(below)) b.center = true;
      } else if (b.y0 > 0.55) b.k = 'note';
      return;
    }
    if (close && rel <= 1.05 && txt.length <= 200 && (centredOn(above) || centredOn(below) || FIG_LABEL.test(txt))) {
      b.k = 'cap';
      b.center = true;
    }
  });
}

/**
 * 2.1.3.6: a short line set apart in italic, at the text's size, with text after it, is a section's
 * subheading ("Human touch"). It was a one-line paragraph, so nothing kept it with its text and
 * it could end a page alone (pranjal). Bold ones were headings already.
 */
function markSubheadings(blocks: Block[], H: number, body: number) {
  blocks.forEach((b, i) => {
    // 2.5.5.21: a short centred italic line (or two) right under a title is its subtitle
    const above = blocks[i - 1];
    if (b.k === 'p' && b.center && above?.k === 'h' && (above.level ?? 3) <= 2 && !above.num) {
      const t = b.runs
        .map((r) => r.t)
        .join('')
        .trim();
      if (t && t.length <= 100 && b.runs.every((r) => r.i || !r.t.trim())) {
        b.k = 'h';
        b.level = 3;
        delete b.open;
        return;
      }
    }
    if (b.k !== 'p' || b.indent || b.center) return;
    const next = blocks[i + 1];
    if (!next || next.k !== 'p') return;
    const txt = b.runs
      .map((r) => r.t)
      .join('')
      .trim();
    const rel = b.rel ?? 1;
    if (!txt || txt.length > 70 || TERMINAL.test(txt) || rel < 0.95 || rel > 1.12) return;
    if (!b.runs.every((r) => r.i || !r.t.trim())) return;
    if ((b.y1 - b.y0) * H > body * 1.8) return; // one line
    b.k = 'h';
    b.level = 3;
    delete b.open;
  });
}

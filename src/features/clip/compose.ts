/**
 * Image export, in two steps.
 *
 * 1. Content: the passage as one tall bitmap the width of the text block, either the book's own
 *    pages stitched by the void-eater ("Original") or the passage re-set in serif type on a plain
 *    card ("Editorial"). Alongside it: where each sentence sits, so a tapped sentence can be
 *    highlighted.
 * 2. Frame: that bitmap placed on one image as tall as the passage, with even margins all round
 *    and a footer. (2.4.5.5, pranjal: the 4:5 Feed and 9:16 Story sizes and their carousels are
 *    gone, to keep it simple.)
 *
 * Content is built once per style/theme; changing the highlights only redraws the frame. Every step is plain 2D canvas drawing (no ctx.filter, which iOS Safari lacks).
 */
import type { PDFDocumentProxy } from '../../lib/pdfjs';
import { PAGE_BG, isInverted, tintCanvas } from '../../lib/tint';
import { pageImageMatrices, toCanvasSpace } from '../../lib/pageImages';
import type { ClipRange, ReaderTheme } from '../../types';
import { blankFurniture, gapBetween, render, trimSlices, type Trim } from './image';
import { ENDS_SENTENCE, LIST, type Line, type PageLayout } from './layout';
import type { Block } from './text';

export type Style = 'original' | 'editorial';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Sentence {
  id: number;
  text: string;
  /** One per line the sentence touches, in content pixels. */
  rects: Rect[];
}

export interface Content {
  canvas: HTMLCanvasElement;
  bg: string;
  theme: ReaderTheme;
  style: Style;
  sentences: Sentence[];
}

/** Output width; the image is as tall as the passage. */
const FRAME_W = 1600;
const MARGIN = 0.08; // of the frame width, on every side
const MAX_PIXELS = 12_000_000; // iOS caps a canvas at 16.7 MP; leave room for the frame canvases

/** Width the content is built at (the frame minus its side margins). */
export const CONTENT_WIDTH = Math.round(FRAME_W * (1 - MARGIN * 2));

// ---------------------------------------------------------------- sentences

type Seg = { index: number; segment: string };
function sentenceSpans(text: string): Array<{ a: number; b: number }> {
  let segs: Seg[];
  const S = (Intl as unknown as { Segmenter?: new (l: string, o: object) => { segment: (t: string) => Iterable<Seg> } })
    .Segmenter;
  if (S) segs = [...new S('en', { granularity: 'sentence' }).segment(text)];
  else {
    segs = [];
    const re = /[^.!?]+(?:[.!?]+["”’)\]]*|$)\s*/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) && m[0]) segs.push({ index: m.index, segment: m[0] });
  }
  const out: Array<{ a: number; b: number }> = [];
  for (const s of segs) {
    let a = s.index;
    let b = s.index + s.segment.length;
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    if (b - a > 1) out.push({ a, b });
  }
  return out;
}

/** Body lines grouped into paragraphs (headings and list items on their own), as in text.ts. */
function paragraphsOf(lines: Array<{ line: Line; layout: PageLayout; page: number }>) {
  const paras: Array<typeof lines> = [];
  let prev: (typeof lines)[number] | null = null;
  for (const cur of lines) {
    const { line, layout } = cur;
    const heading = line.size > layout.bodySize * 1.15;
    const indent = line.x0 - layout.left > (layout.bodySize * 0.8) / layout.width;
    let fresh = !prev || heading || LIST.test(line.text) || prev.line.size > prev.layout.bodySize * 1.15;
    if (!fresh && prev) {
      fresh =
        prev.page === cur.page
          ? line.baseline - prev.line.baseline > layout.pitch * 1.3 || indent
          : ENDS_SENTENCE.test(prev.line.text) && indent;
    }
    if (fresh) paras.push([cur]);
    else paras[paras.length - 1].push(cur);
    prev = cur;
  }
  return paras;
}

// ---------------------------------------------------------------- Original

export async function originalContent(
  doc: PDFDocumentProxy,
  range: ClipRange,
  theme: ReaderTheme,
  width: number,
): Promise<Content> {
  const trims = await trimSlices(doc, range);
  if (!trims.length) throw new Error('Nothing to export: the clip is empty.');
  const left = Math.min(...trims.map((t) => t.left));
  const right = Math.max(...trims.map((t) => t.right));
  const ptW = trims[0].layout.width;
  const textPt = (right - left) * ptW;
  const gapsPt = trims.slice(1).map((t, i) => gapBetween(trims[i], t));
  // blank bands inside a page (a cleared figure, a section break) close up to a short gap
  const closed = (t: Trim) => t.layout.pitch * 1.6;
  const removed = (t: Trim) => t.holes.reduce((s, h) => s + Math.max(0, h.bottom - h.top - closed(t)), 0);
  const heightPt =
    trims.reduce((s, t) => s + (t.bottom - t.top - removed(t)) * t.layout.height, 0) + gapsPt.reduce((s, g) => s + g, 0);
  const scale = Math.min(width / textPt, Math.sqrt(MAX_PIXELS / (textPt * heightPt)));

  const out = document.createElement('canvas');
  out.width = Math.round(textPt * scale);
  out.height = Math.max(1, Math.round(heightPt * scale));
  const ctx = out.getContext('2d')!;
  const bg = PAGE_BG[theme];
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);

  const placed: Array<{ line: Line; layout: PageLayout; page: number; map: (x: number, y: number) => [number, number] }> = [];
  let y = 0;
  for (let i = 0; i < trims.length; i++) {
    const t = trims[i];
    const r = await render(doc, t.page, scale);
    blankFurniture(r.canvas, t.layout);
    // each page is tinted on its own so its photos can be kept (see tint.ts)
    const imgs = theme !== 'light' ? toCanvasSpace(await pageImageMatrices(r.page, r.task), r.transform) : [];
    const page = tintCanvas(r.canvas, theme, imgs);
    const pw = page.width;
    const ph = page.height;
    const sw = (right - left) * pw;
    // the slice as kept bands, each hole shortened to `closed`
    const cut = t.holes.map((h) => ({ ...h, drop: Math.max(0, h.bottom - h.top - closed(t)) }));
    const oy = y;
    const map = (fx: number, fy: number): [number, number] => {
      let d = 0;
      for (const h of cut) {
        if (fy >= h.bottom) d += h.drop;
        else if (fy > h.top) d += Math.min(h.drop, Math.max(0, fy - h.top - (h.bottom - h.top - h.drop) / 2)); // the middle folds away
      }
      return [(fx - left) * pw, oy + (fy - t.top - d) * ph];
    };
    const edges = [
      t.top,
      ...cut.flatMap((h) => [h.top + (h.bottom - h.top - h.drop) / 2, h.bottom - (h.bottom - h.top - h.drop) / 2]),
      t.bottom,
    ];
    for (let k = 0; k < edges.length; k += 2) {
      const a = edges[k];
      const b = edges[k + 1];
      if (b <= a) continue;
      ctx.drawImage(page, left * pw, a * ph, sw, (b - a) * ph, 0, map(0, a)[1], sw, (b - a) * ph);
    }
    page.width = 0;
    const sh = map(0, t.bottom)[1] - oy;
    for (const line of t.layout.lines) {
      const mid = (line.top + line.bottom) / 2;
      if (mid >= t.top && mid <= t.bottom) placed.push({ line, layout: t.layout, page: t.page, map });
    }
    y += sh;
    if (i < gapsPt.length) {
      y += gapsPt[i] * scale;
    }
  }

  // sentences, segmented per paragraph so a heading never runs into the text below it
  const sentences: Sentence[] = [];
  for (const para of paragraphsOf(placed.map(({ line, layout, page }) => ({ line, layout, page })))) {
    const items = para.map((p) => placed.find((q) => q.line === p.line)!);
    let text = '';
    const at: Array<{ k: number; c: number } | null> = [];
    items.forEach((it, k) => {
      if (k) {
        const prevText = items[k - 1].line.text;
        if (!(/\p{Ll}-$/u.test(prevText) && /^\p{Ll}/u.test(it.line.text))) {
          text += ' ';
          at.push(null);
        }
      }
      for (let c = 0; c < it.line.text.length; c++) at.push({ k, c });
      text += it.line.text;
    });
    for (const { a, b } of sentenceSpans(text)) {
      const perLine = new Map<number, { c0: number; c1: number }>();
      for (let i = a; i < b; i++) {
        const p = at[i];
        if (!p) continue;
        const e = perLine.get(p.k);
        if (e) e.c1 = p.c;
        else perLine.set(p.k, { c0: p.c, c1: p.c });
      }
      const rects: Rect[] = [];
      for (const [k, { c0, c1 }] of perLine) {
        const { line, map } = items[k];
        const [x0, y0] = map(line.xs[c0], line.top);
        const [x1, y1] = map(line.xs[c1 + 1] ?? line.x1, line.bottom);
        rects.push({ x: x0, y: y0, w: Math.max(1, x1 - x0), h: y1 - y0 });
      }
      if (rects.length) sentences.push({ id: sentences.length, text: text.slice(a, b), rects });
    }
  }
  return { canvas: out, bg, theme, style: 'original', sentences };
}

// ---------------------------------------------------------------- Editorial

export const CARD_BG: Record<ReaderTheme, string> = {
  light: '#fdfbf8', // warm paper; 2.5.4.2 (pranjal): 90% of the way from #f8f3ea to Spread's Light paper #fefcf9
  sepia: '#efe2c6',
  dark: '#1c1b1a',
  black: '#000000',
};
const CARD_INK: Record<ReaderTheme, string> = { light: '#1c1917', sepia: '#3a2e1c', dark: '#e7e5e4', black: '#ececec' };
const CARD_ACCENT: Record<ReaderTheme, string> = { light: '#a1561c', sepia: '#8a5a24', dark: '#d9a45f', black: '#d9a45f' };
export const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, 'Times New Roman', serif";

interface Word {
  text: string;
  bold: boolean;
  italic: boolean;
  /** Character offset of the word in the block's plain text. */
  at: number;
  /** Continues the previous word with no space (emphasis inside a word). */
  glue?: boolean;
}

/** Markdown inline emphasis (*, **, ***) into styled words. */
function words(md: string): { plain: string; words: Word[] } {
  const out: Word[] = [];
  let plain = '';
  const re = /(\*{1,3})([^*]+)\1|([^*]+)|(\*+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) {
    const stars = m[1]?.length ?? 0;
    const chunk = m[2] ?? m[3] ?? m[4] ?? '';
    const bold = stars >= 2;
    const italic = stars === 1 || stars === 3;
    const parts = chunk.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        plain += ' ';
        continue;
      }
      const glue = !!out.length && !!plain && !plain.endsWith(' ');
      out.push({ text: part, bold, italic, at: plain.length, glue });
      plain += part;
    }
  }
  return { plain, words: out };
}

interface LaidWord {
  x: number;
  w: number;
  word: Word;
  font: string;
  color: string;
  sentence: number;
}
interface LaidLine {
  y: number; // baseline
  top: number;
  bottom: number;
  words: LaidWord[];
}

/** The passage re-set as a typeset card: serif body, a heading, hanging list numbers. */
export function editorialContent(blocks: Block[], theme: ReaderTheme, width: number): Content {
  if (!blocks.length) throw new Error('No text in this clip to typeset. Try Original.');
  const measure = document.createElement('canvas').getContext('2d')!;
  const lay = (f: number) => {
    const body = Math.round(width * 0.042 * f);
    const lead = body * 1.52;
    const lines: LaidLine[] = [];
    const sentences: Array<{ text: string }> = [];
    let y = 0;
    let prevKind: Block['kind'] | null = null;
    for (const b of blocks) {
      const heading = b.kind === 'heading';
      const size = heading ? Math.round(body * 1.32) : body;
      const lh = heading ? size * 1.28 : lead;
      if (prevKind) {
        const gap = heading
          ? body * 1.5
          : prevKind === 'heading'
            ? body * 0.7
            : b.kind === 'item' && prevKind === 'item'
              ? body * 0.45
              : body * 0.9;
        y += gap;
      }
      prevKind = b.kind;
      let md = b.md;
      let hang = 0;
      let marker = '';
      if (b.kind === 'item') {
        const m = LIST.exec(b.plain);
        if (m) {
          marker = /\d/.test(m[1]) ? m[1].replace(')', '.') : '•';
          md = md.replace(LIST, '');
          hang = body * 1.7;
        }
      }
      const { plain, words: ws } = words(md);
      const spans = sentenceSpans(plain);
      const base = sentences.length;
      spans.forEach((s) => sentences.push({ text: plain.slice(s.a, s.b) }));
      const sentenceOf = (at: number) => {
        const i = spans.findIndex((s) => at >= s.a && at < s.b);
        return i < 0 ? -1 : base + i;
      };
      const fontOf = (w: Word) => `${w.italic || heading ? 'italic ' : ''}${w.bold || heading ? '600 ' : ''}${size}px ${SERIF}`;
      const ink = heading ? CARD_ACCENT[theme] : CARD_INK[theme];
      measure.font = `${size}px ${SERIF}`;
      const space = measure.measureText(' ').width;
      const maxW = width - hang;
      const startLine = lines.length;
      let cur: LaidWord[] = [];
      let x = 0;
      const flush = () => {
        lines.push({ y: y + lh * 0.78, top: y + lh * 0.12, bottom: y + lh * 0.98, words: cur });
        y += lh;
        cur = [];
        x = 0;
      };
      for (const w of ws) {
        measure.font = fontOf(w);
        const ww = measure.measureText(w.text).width;
        if (cur.length && !w.glue && x + space + ww > maxW) flush();
        const g = cur.length && !w.glue ? space : 0;
        cur.push({ x: hang + x + g, w: ww, word: w, font: fontOf(w), color: ink, sentence: sentenceOf(w.at) });
        x += g + ww;
      }
      if (cur.length) flush();
      if (marker && lines[startLine]) {
        const font = `600 ${body}px ${SERIF}`;
        measure.font = font;
        lines[startLine].words.unshift({
          x: 0,
          w: measure.measureText(marker).width,
          word: { text: marker, bold: true, italic: false, at: -1 },
          font,
          color: CARD_ACCENT[theme],
          sentence: -1,
        });
      }
    }
    return { lines, sentences, height: Math.ceil(y + body * 0.3) };
  };

  let l = lay(1);
  if (width * l.height > MAX_PIXELS) l = lay(Math.sqrt(MAX_PIXELS / (width * l.height)));
  const out = document.createElement('canvas');
  out.width = width;
  out.height = Math.max(1, l.height);
  const ctx = out.getContext('2d')!;
  const bg = CARD_BG[theme];
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.textBaseline = 'alphabetic';
  const rects = new Map<number, Rect[]>();
  for (const line of l.lines) {
    const per = new Map<number, { x0: number; x1: number }>();
    for (const w of line.words) {
      ctx.font = w.font;
      ctx.fillStyle = w.color;
      ctx.fillText(w.word.text, w.x, line.y);
      if (w.sentence < 0) continue;
      const e = per.get(w.sentence);
      if (e) e.x1 = w.x + w.w;
      else per.set(w.sentence, { x0: w.x, x1: w.x + w.w });
    }
    for (const [id, { x0, x1 }] of per) {
      const list = rects.get(id) ?? [];
      list.push({ x: x0, y: line.top, w: x1 - x0, h: line.bottom - line.top });
      rects.set(id, list);
    }
  }
  const sentences: Sentence[] = l.sentences.map((s, id) => ({ id, text: s.text, rects: rects.get(id) ?? [] }));
  return { canvas: out, bg, theme, style: 'editorial', sentences };
}

// ---------------------------------------------------------------- frames

const FOOTER_RULE: Record<ReaderTheme, string> = { light: '#e7e2da', sepia: '#d9ccb0', dark: '#3a3a3a', black: '#262626' };
const FOOTER_INK: Record<ReaderTheme, string> = { light: '#78716c', sepia: '#7a6a50', dark: '#a8a29e', black: '#a3a3a3' };

export interface FrameOptions {
  /** Attribution text for the footer. */
  footer: string;
  /** Highlighted sentences, each in its own colour (2.5.4). */
  highlights: ReadonlyMap<number, Mark>;
}

export interface Slide {
  canvas: HTMLCanvasElement;
  /** Sentence boxes on this slide, in its pixels, for tap-to-highlight. */
  hits: Array<{ id: number } & Rect>;
}

/** 2.4.5.6 (pranjal): three owl highlight colours. Gold, the eye of a snowy or eagle owl; rufous, a
 * tawny owl's plumage; slate, the blue-grey of a great grey owl (no owl is truly blue). */
export type Mark = 'gold' | 'rufous' | 'slate';
export const MARKS: Record<Mark, { name: string; light: string; dark: string }> = {
  gold: { name: 'Gold', light: '#ffdf86', dark: 'rgb(255 176 64 / 0.34)' },
  rufous: { name: 'Rufous', light: '#f8c5a4', dark: 'rgb(240 118 70 / 0.36)' },
  slate: { name: 'Slate', light: '#b6cdf0', dark: 'rgb(104 156 228 / 0.42)' },
};

interface Band extends Rect {
  mark: Mark;
  pad: number;
  /** padded left and right edges, in frame pixels */
  x0: number;
  x1: number;
  /** square at that end because it meets another colour */
  cutL?: boolean;
  cutR?: boolean;
}

/** 2.5.4 (pranjal): highlighted sentences read as one stroke. Neighbouring sentences of one colour
 * become one band per line, so no seam shows where one ends and the next begins; where two colours
 * meet on a line, each stops square at the middle of the gap instead of overlapping. */
function bands(sentences: Sentence[], highlights: ReadonlyMap<number, Mark>, place: (r: Rect) => Rect): Band[] {
  const out: Band[] = [];
  let run = new Map<number, Band>();
  let prev: { id: number; mark: Mark } | null = null;
  for (const s of sentences) {
    const mark = highlights.get(s.id);
    if (!mark) continue;
    if (!prev || prev.mark !== mark || prev.id !== s.id - 1) run = new Map();
    prev = { id: s.id, mark };
    for (const r of s.rects.map(place)) {
      const line = Math.round(r.y);
      const b = run.get(line);
      if (b) {
        const right = Math.max(b.x + b.w, r.x + r.w);
        b.x = Math.min(b.x, r.x);
        b.w = right - b.x;
        b.h = Math.max(b.h, r.h);
      } else {
        const nb: Band = { ...r, mark, pad: 0, x0: 0, x1: 0 };
        run.set(line, nb);
        out.push(nb);
      }
    }
  }
  for (const b of out) {
    b.pad = b.h * 0.14;
    b.x0 = b.x - b.pad;
    b.x1 = b.x + b.w + b.pad;
  }
  const lines = new Map<number, Band[]>();
  for (const b of out) lines.set(Math.round(b.y), [...(lines.get(Math.round(b.y)) ?? []), b]);
  for (const row of lines.values()) {
    row.sort((a, b) => a.x - b.x);
    for (let i = 1; i < row.length; i++) {
      const a = row[i - 1];
      const b = row[i];
      if (a.mark === b.mark || a.x1 <= b.x0) continue;
      const mid = (a.x + a.w + b.x) / 2;
      a.x1 = b.x0 = mid;
      a.cutR = b.cutL = true;
    }
  }
  return out;
}

/** One fill per colour, so bands of a colour never darken where they touch. Light pages multiply the
 * tint in, dark ones screen it. */
function paintBands(ctx: CanvasRenderingContext2D, theme: ReaderTheme, list: Band[]) {
  const dark = isInverted(theme);
  for (const mark of Object.keys(MARKS) as Mark[]) {
    const mine = list.filter((b) => b.mark === mark);
    if (!mine.length) continue;
    ctx.save();
    ctx.globalCompositeOperation = dark ? 'screen' : 'multiply';
    ctx.fillStyle = dark ? MARKS[mark].dark : MARKS[mark].light;
    ctx.beginPath();
    for (const b of mine) {
      const y = b.y - b.pad * 0.4;
      const h = b.h + b.pad * 0.8;
      const l = b.cutL ? 0 : b.pad;
      const r = b.cutR ? 0 : b.pad;
      if (ctx.roundRect) ctx.roundRect(b.x0, y, b.x1 - b.x0, h, [l, r, r, l]);
      else ctx.rect(b.x0, y, b.x1 - b.x0, h); // iOS before 16
    }
    ctx.fill();
    ctx.restore();
  }
}

/** The content laid onto the output image: even margins, footer, highlights. */
export function frames(content: Content, opts: FrameOptions): Slide[] {
  const W = FRAME_W;
  const c = content.canvas;
  const m = Math.round(W * MARGIN);
  const fontPx = Math.round(W * 0.019);
  const footerH = Math.round(fontPx * 3);
  const f = Math.min(1, (W - m * 2) / c.width);
  const cw = c.width * f;
  const sh = c.height * f;
  const x0 = (W - cw) / 2;
  const H = Math.round(sh + m * 2 + footerH);
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = content.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(c, 0, 0, c.width, c.height, x0, m, cw, sh);
  const hits: Slide['hits'] = [];
  for (const s of content.sentences) {
    for (const r of s.rects) {
      const rr = { x: x0 + r.x * f, y: m + r.y * f, w: r.w * f, h: r.h * f };
      hits.push({ id: s.id, ...rr });
    }
  }
  paintBands(
    ctx,
    content.theme,
    bands(content.sentences, opts.highlights, (r) => ({ x: x0 + r.x * f, y: m + r.y * f, w: r.w * f, h: r.h * f })),
  );
  const fy = H - m - footerH + fontPx * 0.6;
  ctx.font = `${content.style === 'editorial' ? 'italic ' : ''}${fontPx}px ${SERIF}`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = FOOTER_RULE[content.theme];
  ctx.fillRect(m, fy, W - m * 2, Math.max(1, Math.round(W / 1000)));
  ctx.fillStyle = FOOTER_INK[content.theme];
  let text = opts.footer;
  while (ctx.measureText(text).width > W - m * 2 && text.length > 8) text = `${text.slice(0, -2).trimEnd()}…`;
  ctx.fillText(text, m, fy + footerH / 2);
  return [{ canvas: out, hits }];
}

export async function slideBlobs(slides: Slide[]): Promise<Blob[]> {
  const out: Blob[] = [];
  for (const s of slides) {
    const blob = await new Promise<Blob | null>((res) => s.canvas.toBlob(res, 'image/png'));
    s.canvas.width = 0;
    if (!blob) throw new Error("Couldn't create the image.");
    out.push(blob);
  }
  return out;
}

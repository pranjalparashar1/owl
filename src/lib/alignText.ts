/**
 * 2.7.6.32, Classic: a selection's highlight lands on the printed words. pdf.js's text layer sets
 * each run of text in a stand-in font (the phone's serif or sans) and only stretches the whole run
 * to the printed run's width, so inside it the words drift off the letters on the page: by the end
 * of "Dhaval Shroff," the highlight stopped short of the last f (a book's ff is one glyph,
 * narrower than two stand-in f's), and "San Francisco" ended at "Francis". The page's operator
 * list says where every glyph is; each word of the text layer is spaced (letter-spacing) to start
 * and end where its glyphs do, so a selected word is highlighted from its first letter to its last.
 */

interface Glyph {
  unicode?: string;
  width?: number;
  isSpace?: boolean;
}
interface OpList {
  fnArray: ArrayLike<number>;
  argsArray: unknown[];
}
interface Item {
  str?: string;
  transform?: number[];
}

const SHOW_TEXT = new Set([44, 45, 46, 47]);
const BEGIN_TEXT = 31;
const CHAR_SPACING = 33;
const WORD_SPACING = 34;
const H_SCALE = 35;
const SET_LEADING = 36;
const SET_FONT = 37;
const MOVE_TEXT = new Set([40, 41]);
const SET_MATRIX = 42;
const NEXT_LINE = new Set([43, 46, 47]);
const ANNOT_BEGIN = 80;
const ANNOT_END = 81;

/** What lines glyphs up with text: letters, with spaces and invisible marks left out. */
// eslint-disable-next-line no-control-regex -- control codes are what a lost ligature reads as
const IGNORE = /[\s\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff\u0000-\u001f\ue000-\uf8ff\ufffd]/;
const keyOf = (s: string) => {
  let k = '';
  for (const c of s.normalize('NFKC')) if (!IGNORE.test(c)) k += c;
  return k;
};

/** Each key character the page paints, with where it starts and ends along its line. */
function glyphKeys(ops: OpList): { keys: string; x0: Float64Array; x1: Float64Array } {
  const { fnArray, argsArray } = ops;
  let keys = '';
  const xs0: number[] = [];
  const xs1: number[] = [];
  let [x, lineX, sx, size, leading, tc, tw, hs] = [0, 0, 1, 0, 0, 0, 0, 1];
  let annot = 0;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    if (fn === ANNOT_BEGIN) annot++;
    else if (fn === ANNOT_END) annot = Math.max(0, annot - 1);
    if (annot) continue;
    // pdf.js 5 packs Tm's six numbers into one typed array
    const raw = argsArray[i] as ArrayLike<unknown> | null;
    const a = (raw && raw.length === 1 && typeof raw[0] === 'object' ? raw[0] : raw) as ArrayLike<number> | null;
    const n = (k: number, or = 0) => Number(a?.[k]) || or;
    if (fn === SET_FONT) size = Math.abs(Number((argsArray[i] as unknown[])?.[1]) || 0);
    else if (fn === CHAR_SPACING) tc = n(0);
    else if (fn === WORD_SPACING) tw = n(0);
    else if (fn === H_SCALE) hs = n(0, 100) / 100;
    else if (fn === BEGIN_TEXT) [x, lineX, sx] = [0, 0, 1];
    else if (fn === SET_LEADING) leading = n(0);
    else if (MOVE_TEXT.has(fn)) {
      lineX += n(0) * sx;
      x = lineX;
      if (fn === 41) leading = -n(1);
    } else if (fn === SET_MATRIX) [sx, x, lineX] = [n(0, 1), n(4), n(4)];
    else if (NEXT_LINE.has(fn)) x = lineX;
    void leading;
    if (!SHOW_TEXT.has(fn)) continue;
    const em = size * sx * hs || 1;
    const gs = (argsArray[i] as unknown[])?.[0];
    if (!Array.isArray(gs)) continue;
    for (const g of gs as Array<Glyph | number | null>) {
      if (typeof g === 'number') {
        x -= (g / 1000) * em;
        continue;
      }
      if (!g) continue;
      const start = x;
      x += ((g.width ?? 0) / 1000) * em + (tc + (g.isSpace ? tw : 0)) * sx * hs;
      const k = keyOf(g.unicode ?? '');
      // a ligature's letters share its glyph evenly
      const step = (x - start) / (k.length || 1);
      for (let j = 0; j < k.length; j++) {
        keys += k[j];
        xs0.push(start + step * j);
        xs1.push(start + step * (j + 1));
      }
    }
  }
  return { keys, x0: Float64Array.from(xs0), x1: Float64Array.from(xs1) };
}

/** Per text item, where each of its characters starts and ends on its line (null: a space, or
 * not found), from the page's operator list. Items that can't be lined up get null. */
export function charSpans(items: Item[], ops: OpList): Array<Array<[number, number] | null> | null> {
  const { keys, x0, x1 } = glyphKeys(ops);
  // the text's key characters, each with where it sits (item, offset)
  const tk: string[] = [];
  const where: Array<[number, number]> = [];
  items.forEach((it, i) => {
    const s = it.str ?? '';
    for (let o = 0; o < s.length; o++)
      for (const c of keyOf(s[o])) {
        tk.push(c);
        where.push([i, o]);
      }
  });
  // glyph key index for each text key (-1: none); resync on a run of 3, as repairText does
  const map = new Int32Array(tk.length).fill(-1);
  const same = (a: number, b: number) => keys.slice(a, a + 3) === tk.slice(b, b + 3).join('');
  let i = 0;
  let j = 0;
  while (i < keys.length && j < tk.length) {
    if (keys[i] === tk[j]) {
      map[j++] = i++;
      continue;
    }
    let found = false;
    for (let d = 1; d <= 40 && !found; d++) {
      if (i + d < keys.length && same(i + d, j)) {
        i += d;
        found = true;
      } else if (d <= 8 && j + d < tk.length && same(i, j + d)) {
        j += d;
        found = true;
      }
    }
    if (!found) break;
  }
  const out: Array<Array<[number, number] | null> | null> = items.map((it) => Array((it.str ?? '').length).fill(null));
  const bad = new Set<number>();
  for (let t = 0; t < tk.length; t++) {
    const [it, o] = where[t];
    const g = map[t];
    if (g < 0) {
      bad.add(it);
      continue;
    }
    const row = out[it]!;
    const had = row[o];
    row[o] = had ? [Math.min(had[0], x0[g]), Math.max(had[1], x1[g])] : [x0[g], x1[g]];
  }
  for (const it of bad) out[it] = null;
  return out;
}

const TOKEN = /\s+|\S+/g;

/**
 * Spaces each word of a pdf.js text layer span to sit over its printed glyphs. `natural` measures
 * a string's width in the span's font, in em. Keeps the span's
 * total width, so pdf.js's own stretch (--scale-x) still fits the line.
 */
export function alignSpan(span: HTMLElement, pos: Array<[number, number] | null>, natural: (s: string) => number): boolean {
  const str = span.textContent ?? '';
  if (str.length < 2 || pos.length !== str.length) return false;
  const tokens = [...str.matchAll(TOKEN)].map((m) => ({ t: m[0], at: m.index!, word: /\S/.test(m[0]) }));
  const words = tokens.filter((t) => t.word);
  if (words.length < 2) return false; // one word: pdf.js's stretch already fits it
  // each word's printed start and end
  const ends: Array<[number, number]> = [];
  for (const w of words) {
    let a = Infinity;
    let b = -Infinity;
    for (let o = w.at; o < w.at + w.t.length; o++) {
      const p = pos[o];
      if (!p) continue;
      a = Math.min(a, p[0]);
      b = Math.max(b, p[1]);
    }
    if (!(b > a)) return false;
    ends.push([a, b]);
  }
  // words in reading order, left to right (a right-to-left run is left alone)
  for (let k = 1; k < ends.length; k++) if (ends[k][0] < ends[k - 1][1] - (ends[k - 1][1] - ends[k - 1][0]) * 0.5) return false;
  const total = natural(str);
  if (!(total > 0)) return false;
  // spaces before the first word and after the last keep their own width; the words and the gaps
  // between them share the rest, as printed
  const lead = tokens[0].word ? 0 : natural(tokens[0].t);
  const last = tokens[tokens.length - 1];
  const trail = last.word || tokens.length < 2 ? 0 : natural(last.t);
  const inner = total - lead - trail;
  const from = ends[0][0];
  const span0 = ends[ends.length - 1][1] - from;
  if (!(inner > 0) || !(span0 > 0)) return false;
  const k = inner / span0;
  const frag = document.createDocumentFragment();
  let wi = 0;
  for (let ti = 0; ti < tokens.length; ti++) {
    const tok = tokens[ti];
    let target: number;
    if (tok.word) target = (ends[wi][1] - ends[wi][0]) * k;
    else if (ti === 0 || ti === tokens.length - 1) target = natural(tok.t);
    else target = (ends[wi][0] - ends[wi - 1][1]) * k; // the gap up to the next word
    if (tok.word) wi++;
    const el = document.createElement('span');
    el.className = 'tw';
    el.textContent = tok.t;
    const own = natural(tok.t);
    // letter-spacing in em of the span's font size, so pdf.js can rescale the layer
    const ls = (target - own) / tok.t.length;
    if (Number.isFinite(ls) && Math.abs(ls) > 0.001) el.style.letterSpacing = `${ls.toFixed(4)}em`;
    frag.appendChild(el);
  }
  span.replaceChildren(frag);
  return true;
}

let ctx: CanvasRenderingContext2D | null = null;
/** Lines up every span of a pdf.js text layer (`divs`, one per item with a `str`, in order). */
export function alignLayer(items: Item[], divs: HTMLElement[], ops: OpList): void {
  if (items.length !== divs.length) return;
  const spans = charSpans(items, ops);
  ctx ??= document.createElement('canvas').getContext('2d');
  if (!ctx) return;
  const c = ctx;
  for (let i = 0; i < divs.length; i++) {
    const div = divs[i];
    const pos = spans[i];
    const t = items[i].transform;
    // horizontal text only; a span pdf.js didn't stretch (one letter) is left as it is
    if (!pos || !div.isConnected || (t && (Math.abs(t[1]) > 1e-6 || Math.abs(t[2]) > 1e-6 || t[0] <= 0))) continue;
    if (div.textContent !== items[i].str) continue;
    c.font = `100px ${div.style.fontFamily || 'sans-serif'}`;
    alignSpan(div, pos, (s) => c.measureText(s).width / 100);
  }
}

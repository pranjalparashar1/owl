/**
 * 2.1.0.1–2.1.0.2, Spread mode: letters a PDF never gave text for. Many ebook PDFs map a ligature
 * glyph (fi, fl, ff, ffi, ffl, ft), and sometimes a plain f, to a control code, a private-use
 * code, an invisible format mark or even a space. pdf.js's text then reads "nancial", "o ce" or
 * "a er". The operator list still holds every glyph pdf.js painted, in the same order as the
 * text, with its width and sometimes its name, so: line the glyphs up with the text, find each
 * glyph that painted ink but gave no letters (a hole), work out what it was, and put it back.
 */

export const LIGS: Record<string, string> = {
  '\ufb00': 'ff',
  '\ufb01': 'fi',
  '\ufb02': 'fl',
  '\ufb03': 'ffi',
  '\ufb04': 'ffl',
  '\ufb05': 'st',
  '\ufb06': 'st',
};
/** A character with no real text behind it: a control code or a private-use code. */
// eslint-disable-next-line no-control-regex -- control codes are exactly what this finds
export const UNKNOWN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ue000-\uf8ff\ufffd]/;
/** What doesn't count when lining glyphs up with text: spaces, invisible marks, unknown codes. */
// eslint-disable-next-line no-control-regex -- as above
const IGNORE = /[\s\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff\u0000-\u0008\u000e-\u001f\ue000-\uf8ff\ufffd]/;
const LETTER = /[a-zà-ÿ]/i;
const keyOf = (s: string) => {
  let k = '';
  for (const c of s.normalize('NFKC')) if (!IGNORE.test(c)) k += c;
  return k;
};

// common words with each ligature: one hit settles what a glyph is, for every place it's used
const WORDS: Record<string, string> = {
  fi: 'first find final finally financial finance field fight figure file fill film fine finger finish fire firm fish fit five fix fifteen fifty fig fist fiscal fiction fierce fiery fiber fibre benefit profit define definite definitely specific scientific significant significance confidence confident satisfied identified justified qualified artificial sacrifice magnificent infinite profile deficit terrific horrific pacific classified modified notified unified certified verified fiancee fiance filter final finest confirm defiant suffix magnify signify identify justify satisfy qualify modify notify unify certify verify classify simplify terrify clarify amplify purify fifth refine refined',
  fl: 'floor flow fly flight flat flag flame flash fleet flesh flew flex flip float flood flower fluid flu flock flown influence influential conflict reflect reflection inflation flavor flavour flaw flee fled flirt afloat overflow butterfly deflect flourish flung flush flute flyer flair flank flap flare flask flick flier flinch fling flint flop flora floral flour flown fluent fluffy flurry inflict reflex flexible fluctuate flattered flatter flagship',
  ff: 'off offer office effect effort afford affair affect staff stuff suffer differ different difference coffee buffer offend offense offence offensive effective offset offshore cliff sheriff tariff bluff chaff scoff sniff stiff giraffe affection affirm suffrage offspring diffuse effortless effortlessly offered offering offers suffered suffering differed differs affected affects effects efforts staffer stuffed scuffed puffed huffed offhand offline offbeat',
  ft: 'after left often soft gift shift lift draft craft swift drift theft loft raft afternoon software aircraft crafted lifted shifted drifted gifted softly swiftly deft hefty lofty thrift sift tuft rafter aft fifty fifth twelfth softer softened often hereafter thereafter afterward afterwards aftermath shiftless craftsman spacecraft hovercraft witchcraft daft',
  ffi: 'office officer official officially efficient efficiency sufficient sufficiently difficult difficulty difficulties affiliate affiliated affiliation traffic trafficking coffin suffix effigy affinity affidavit affix inefficient insufficient',
  ffl: 'affluent affluence baffle baffled shuffle shuffled scuffle raffle waffle muffle muffled ruffle ruffled snuffle sniffle affliction afflict afflicted effluent',
  f: 'of if off for from after before itself himself herself myself yourself',
  // 2.1.2.1: display fonts join a capital T and h (Th) at the start of a word, and some ebooks
  // give that glyph no text: "The deal" read "e deal"
  Th: 'the this that these those there their theirs they them themselves then than thus though thought thoughts three through throughout threw thrown throw third thirty thousand thing things think thinking theory therapy theme thank thanks thanksgiving thursday thomas theater theatre threat threats thin thick thief thumb thunder thrill thrive throne thread',
};
const SETS = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, new Set(v.split(' '))]));
const SUFFIX = /(s|es|ed|d|ing|ly|er|ers|est|ness|ment|ments|ion|ions|al|ally|ity|ies|ied|y)$/;

const VOWEL = /[aeiouy]/;
/** The fi, fl, ff, ffi or ffl an unknown glyph most likely was, from the letters around it. */
export function guessLigature(before: string, after: string, letters: number): string {
  const p = before.slice(-1).toLowerCase();
  const a = after.toLowerCase();
  const n = a[0] ?? '';
  const n2 = a[1] ?? '';
  const start = !/[a-zà-ÿ]/.test(p);
  if (letters === 4) return 'Th';
  if (letters === 1) return 'f';
  if (!/[a-z]/.test(n)) return start ? 'fi' : 'ff'; // staff, off
  if (letters === 3 || (letters !== 2 && !start && n === 'c' && /[aou]$|^e$|\be$/.test(before.toLowerCase())))
    return n === 'e' || n === 'u' ? 'ffl' : 'ffi'; // office, efficient; baffle, affluent
  if (start) {
    if ('aouyi'.includes(n)) return 'fl'; // flat, flow, fluid, fly, flight
    if (n === 'e') return 'lrn'.includes(n2) ? 'fi' : 'fl'; // field, fierce; fleet, flesh
    return 'fi'; // first, find, figure, five
  }
  if (n === 's' && !/[a-z]/.test(n2)) return 'ff'; // staffs, cliffs
  if (n === 'e') {
    if (n2 === 'c') return /(re|de|in|con)$|[^aeiou]$/.test(before.toLowerCase()) ? 'fl' : 'ff'; // reflect; effect
    if (n2 === 'd' || n2 === 's') return 'fi'; // justified, satisfies
    return 'ff'; // offer, differ, coffee
  }
  if ('aouyi'.includes(n)) return VOWEL.test(p) && n !== 'i' ? 'ff' : 'fl'; // afford, affair; inflation, conflict
  return 'fi'; // profit, define, significant
}

/** How well `lig` between `L` and `R` makes a word: 3 known, 2 known stem, 1 the rules' guess. */
function score(lig: string, L: string, R: string, letters: number): number {
  const w = (L + lig + R).toLowerCase();
  if (!R && !L) return 0;
  // Th starts a word, before a lowercase letter
  if (lig === 'Th') return !L && /^[a-z]/.test(R) ? (SETS.Th.has(w) ? 4 : SETS.Th.has(w.replace(SUFFIX, '')) ? 2 : 0) : 0;
  if (SETS[lig]?.has(w)) return 3;
  const stem = w.replace(SUFFIX, '');
  if (stem.length > lig.length && (SETS[lig]?.has(stem) || SETS[lig]?.has(stem + 'e'))) return 2;
  return guessLigature(L, R, letters) === lig ? 1 : 0;
}

/** Fixes left in a string: \ufb01-style characters become letters; any other unknown code goes, unless
 * letters touch it, when it's most likely a lost ligature. */
export function fixLigatures(s: string): string {
  s = s.replace(/[\ufb00-\ufb06]/g, (c) => LIGS[c]);
  if (!UNKNOWN.test(s)) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!UNKNOWN.test(c)) {
      out += c;
      continue;
    }
    const after = s.slice(i + 1).replace(UNKNOWN, '');
    if (LETTER.test(after[0] ?? '') && LETTER.test(out.slice(-1) || ' '))
      out += guessLigature(out.match(/[a-zà-ÿ]*$/i)![0], after, 0);
    else if (LETTER.test(after[0] ?? '') && /(^|\s)$/.test(out)) {
      const word = after.match(/^[a-zà-ÿ]*/i)![0].toLowerCase();
      out += SETS.Th.has('th' + word) ? 'Th' : guessLigature('', after, 0);
    }
  }
  return out;
}

interface Glyph {
  unicode?: string;
  fontChar?: string;
  width?: number;
  isSpace?: boolean;
  originalCharCode?: number;
}
interface OpList {
  fnArray: ArrayLike<number>;
  argsArray: unknown[];
}
interface Hole {
  /** where it falls in the glyphs' key text */
  at: number;
  key: string;
  named?: string;
  /** 1, 2 or 3 letters, from its width */
  letters: number;
  /** pdf.js wrote a space for it */
  ws: boolean;
  prevWs: boolean;
  nextWs: boolean;
  L: string;
  R: string;
}

const SHOW_TEXT = new Set([44, 45, 46, 47]);
const BEGIN_TEXT = 31;
const SET_LEADING = 36; // TL
const CHAR_SPACING = 33; // Tc
const WORD_SPACING = 34; // Tw
const MOVE_TEXT = new Set([40, 41]); // Td, TD: [tx, ty]
const SET_MATRIX = 42; // Tm: [a, b, c, d, e, f]
const NEXT_LINE = new Set([43, 46, 47]); // T* and the two quote operators
const SET_FONT = 37;
const ANNOT_BEGIN = 80;
const ANNOT_END = 81;
// 4: wider than three f's, a Th in a display font (an italic f is narrow next to it)
const CANDIDATES: Record<number, string[]> = { 1: ['f'], 2: ['fi', 'fl', 'ff', 'ft', 'Th'], 3: ['ffi', 'ffl', 'Th'], 4: ['Th'] };

/** What each glyph turned out to be, across the pages read so far (a book uses one font a lot). */
const tally = new Map<string, Map<string, number>>();

/** The holes in the painted text, in order, with the letters around each. */
function holesOf(ops: OpList): { keys: string; holes: Hole[] } {
  const { fnArray, argsArray } = ops;
  // the width of a real "f" in each font, to size the holes against
  const fW = new Map<string, number>();
  let font = '';
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    if (fn === SET_FONT) font = String((argsArray[i] as unknown[])?.[0] ?? '');
    else if (SHOW_TEXT.has(fn)) {
      const gs = (argsArray[i] as unknown[])?.[0];
      if (Array.isArray(gs))
        for (const g of gs as Array<Glyph | number | null>)
          if (g && typeof g === 'object' && g.unicode === 'f' && g.width) fW.set(font, g.width);
    }
  }
  let keys = '';
  let ctx = ''; // the text with spaces and line starts, for the letters around a hole
  const holes: Array<Hole & { ctxAt: number }> = [];
  let annot = 0;
  // 2.1.1.1: where the text is, to tell a new line or word from text that carries straight on.
  // Some ebooks start a new text object (BT, Tm) mid-word at a ligature. Read as a break,
  // "re|flected" got its letters on the far side and a space between: "re flected".
  let [x, y, lineX, sx, sy, size, leading, tc, tw] = [0, 0, 0, 1, 1, 0, 0, 0, 0];
  let end: [number, number] | null = null; // where the last text shown ended
  let broke = false;
  font = '';
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    if (fn === ANNOT_BEGIN) annot++;
    else if (fn === ANNOT_END) annot = Math.max(0, annot - 1);
    if (annot) continue;
    // pdf.js 5 packs Tm's six numbers into one typed array
    const raw = argsArray[i] as ArrayLike<unknown> | null;
    const a = (raw && raw.length === 1 && typeof raw[0] === 'object' ? raw[0] : raw) as ArrayLike<number> | null;
    const n = (k: number, or = 0) => Number(a?.[k]) || or;
    if (fn === SET_FONT) {
      font = String((argsArray[i] as unknown[])?.[0] ?? '');
      size = Math.abs(n(1));
    } else if (fn === CHAR_SPACING) tc = n(0);
    else if (fn === WORD_SPACING) tw = n(0);
    else if (fn === BEGIN_TEXT) [x, y, lineX, sx, sy] = [0, 0, 0, 1, 1];
    else if (fn === SET_LEADING) leading = n(0);
    else if (MOVE_TEXT.has(fn)) {
      lineX += n(0) * sx;
      y += n(1) * sy;
      x = lineX;
      if (fn === 41) leading = -n(1);
    } else if (fn === SET_MATRIX) [sx, sy, x, y, lineX] = [n(0, 1), n(3, 1), n(4), n(5), n(4)];
    else if (NEXT_LINE.has(fn)) {
      y -= leading * sy;
      x = lineX;
      if (!leading) broke = true;
    }
    if (!SHOW_TEXT.has(fn)) continue;
    const em = size * Math.abs(sx) || 1;
    if (ctx && !/\s$/.test(ctx)) {
      if (broke || (end && Math.abs(y - end[1]) > em * 0.3)) ctx += '\n';
      else if (end && Math.abs(x - end[0]) > em * 0.15) ctx += ' ';
    }
    broke = false;
    const gs = (argsArray[i] as unknown[])?.[0];
    if (!Array.isArray(gs)) continue;
    for (const g of gs as Array<Glyph | number | null>)
      if (typeof g === 'number') x -= (g / 1000) * em;
      else if (g) x += ((g.width ?? 0) / 1000) * em + (tc + (g.isSpace ? tw : 0)) * sx;
    end = [x, y];
    for (const g of gs as Array<Glyph | number | null>) {
      if (!g || typeof g !== 'object') continue;
      const u = g.unicode ?? '';
      const k = keyOf(u);
      if (k) {
        keys += k;
        ctx += k;
        continue;
      }
      const ws = /\s/.test(u);
      const named = g.fontChar ? LIGS[g.fontChar] : undefined;
      const w = g.width ?? 0;
      const fw = fW.get(font);
      // its size in letters: next to the font's f when there is one, else in thousandths of an em
      const r = fw ? w / fw : w / 333;
      const letters = named ? named.length : r < 0.6 || r > 6 ? 0 : r < 1.3 ? 1 : r < 2.15 ? 2 : r <= 3.4 ? 3 : 4;
      // a space is a space, a hyphen a hyphen, unless it's as wide as a ligature (or named one)
      const real = g.isSpace || (!named && (ws || /^[\u00ad\u2010\u2011]$/.test(u) || u === '-') && letters < 2);
      if (real || !letters) {
        if (ws && !/\s$/.test(ctx)) ctx += ' ';
        continue;
      }
      holes.push({
        at: keys.length,
        ctxAt: ctx.length,
        key: `${font}|${g.originalCharCode ?? u}|${Math.round(w)}`,
        named,
        letters,
        ws,
        prevWs: !ctx || /\s$/.test(ctx),
        nextWs: false,
        L: '',
        R: '',
      });
    }
  }
  for (const h of holes) {
    h.nextWs = h.ctxAt >= ctx.length || /\s/.test(ctx[h.ctxAt]);
    h.L = ctx.slice(Math.max(0, h.ctxAt - 40), h.ctxAt).match(/[a-zà-ÿ]*$/i)![0];
    h.R = ctx.slice(h.ctxAt, h.ctxAt + 40).match(/^[a-zà-ÿ]*/i)![0];
  }
  return { keys, holes };
}

/** Decides what each kind of hole stands for, by how many words each choice makes. */
function decide(holes: Hole[]): Map<string, string> {
  const byKey = new Map<string, Hole[]>();
  for (const h of holes) {
    const a = byKey.get(h.key);
    if (a) a.push(h);
    else byKey.set(h.key, [h]);
  }
  const out = new Map<string, string>();
  for (const [key, hs] of byKey) {
    const named = hs[0].named;
    if (named) {
      out.set(key, named);
      continue;
    }
    const cands = CANDIDATES[hs[0].letters] ?? [];
    let t = tally.get(key);
    if (!t) tally.set(key, (t = new Map()));
    for (const c of cands) t.set(c, (t.get(c) ?? 0) + hs.reduce((s, h) => s + score(c, h.L, h.R, h.letters), 0));
    let best = cands[0];
    for (const c of cands) if ((t.get(c) ?? 0) > (t.get(best) ?? 0)) best = c;
    if (best) out.set(key, best);
  }
  if (tally.size > 4000) tally.clear();
  return out;
}

/**
 * Puts the lost letters back into pdf.js's text items (`strs`, one per item, in order). Returns
 * new strings, and `join` for an item that carries on the word the item before it ends (pdf.js
 * split it at the lost glyph); anything it can't line up is left to fixLigatures.
 */
export function repairText(strs: string[], ops: OpList | null): { strs: string[]; join: boolean[] } {
  const out = strs.map((s) => s.replace(/[\ufb00-\ufb06]/g, (c) => LIGS[c]));
  if (!ops) return { strs: out.map(fixLigatures), join: [] };
  const { keys, holes } = holesOf(ops);
  if (!holes.length) return { strs: out.map(fixLigatures), join: [] };
  // the text's key characters, each with where it sits (item, offset)
  const tk: string[] = [];
  const where: Array<[number, number]> = [];
  out.forEach((s, it) => {
    for (let o = 0; o < s.length; o++) {
      const k = keyOf(s[o]);
      for (const c of k) {
        tk.push(c);
        where.push([it, o]);
      }
    }
  });
  // line the glyphs' keys up with the text's; the text may skip a glyph (pdf.js drops a glyph
  // painted twice in one place, for fake bold), so resync on a run of 3
  const map = new Int32Array(keys.length + 1).fill(-1);
  let i = 0;
  let j = 0;
  const same = (a: number, b: number) => keys.slice(a, a + 3) === tk.slice(b, b + 3).join('');
  while (i < keys.length && j < tk.length) {
    if (keys[i] === tk[j]) {
      map[i++] = j++;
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
  if (i >= keys.length) map[keys.length] = tk.length; // past the end
  const choice = decide(holes);
  const join: boolean[] = [];
  // edits per item: [offset, chars to delete, text to insert]
  const edits = new Map<number, Array<[number, number, string]>>();
  const add = (it: number, at: number, del: number, ins: string) => {
    const a = edits.get(it);
    if (a) a.push([at, del, ins]);
    else edits.set(it, [[at, del, ins]]);
  };
  for (const h of holes) {
    const letters = choice.get(h.key);
    if (!letters) continue;
    const pj = h.at > 0 ? map[h.at - 1] : -1;
    const nj = map[h.at];
    if ((h.at > 0 && pj < 0) || (nj < 0 && pj < 0)) continue;
    const prev = pj >= 0 ? where[pj] : null;
    const next = nj >= 0 && nj < where.length ? where[nj] : null;
    // what lies between the letters before and after (perhaps across items): pdf.js's stand-in
    const drop = (c: string) =>
      UNKNOWN.test(c) ||
      (/[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/.test(c) && !h.prevWs) ||
      (/\s/.test(c) && h.ws && !h.prevWs && !h.nextWs);
    if (next) {
      const [i0, o0] = prev ? [prev[0], prev[1] + 1] : [next[0], 0];
      for (let it = i0; it <= next[0]; it++) {
        const s = out[it];
        const from = it === i0 ? o0 : 0;
        const to = it === next[0] ? next[1] : s.length;
        for (let o = from; o < to; o++) if (drop(s[o])) add(it, o, 1, '');
      }
      // inside a word but split across items: the next item carries on the same word
      if (prev && prev[0] !== next[0] && !h.prevWs && !h.nextWs) join[next[0]] = true;
    }
    if (prev && (!h.prevWs || !next)) add(prev[0], prev[1] + 1, 0, letters);
    else if (next) add(next[0], next[1], 0, letters);
  }
  for (const [it, es] of edits) {
    let s = out[it];
    // from the end, so offsets hold; at one offset, the delete first so the insert takes its place
    es.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
    const done = new Set<string>();
    for (const [at, del, ins] of es) {
      const id = `${at}|${del}|${ins}`;
      if (del && done.has(id)) continue;
      done.add(id);
      s = s.slice(0, at) + ins + s.slice(at + del);
    }
    out[it] = s;
  }
  return { strs: out.map(fixLigatures), join };
}

/**
 * 2.1.2.3, Spread mode: the book's own words, to tell a compound's line-end hyphen from a word
 * the typesetter broke (pranjal chose this over a dictionary: it works for any language and
 * knows the book's names). Built once in the background from every page's text, saved per book
 * in Cache Storage, and handed to the render workers.
 *
 * "Twitter-|deal": the book never sets "twitterdeal" whole but sets "twitter" and "deal": a
 * compound, the hyphen stays. "Ange-|les": "angeles" is in the book: a break, the halves join.
 */

export interface BookWords {
  /** words set whole, lowercase, with how often */
  words: Record<string, number>;
  /** pairs set with a hyphen mid-line ("twitter-deal"), lowercase, with how often */
  pairs: Record<string, number>;
  /** words counted in all */
  total: number;
  /** 2.1.3.6: characters set at each text size (rounded to 0.5 pt), for the book's body size */
  sizes?: Record<string, number>;
  /** 2.1.3.6: short lines (as `lineKey`), with how many pages set them: a watermark repeats */
  lines?: Record<string, number>;
  /** pages read */
  pages?: number;
}

/** Fewer words than this (a short paper, a flyer) say too little: the page's own guess decides. */
export const MIN_WORDS = 3000;

let book: BookWords | null = null;
let shape: { body: number; repeats: Set<string>; lines: Record<string, number> } | null = null;
export const setBookWords = (w: BookWords | null) => {
  book = w && w.total >= MIN_WORDS ? w : null;
  shape = w ? shapeOf(w) : null;
};

/** 2.1.3.6: a line's text as a key: letters and digits only, lowercase. */
export const lineKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const URLISH = /^(https?:\/\/|www\.)?[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.(com|org|net|io|co|info|ru|in|me|to)(\/\S*)?$/iu;

/** A line that is only a web address ("OceanofPDF.com"). */
export const isUrl = (t: string) => URLISH.test(t.trim());

/** A short line on this share of pages (or more) is stamped on them, not written: a watermark. */
const REPEAT_SHARE = 0.3;
const REPEAT_MIN_PAGES = 8;
function shapeOf(w: BookWords): { body: number; repeats: Set<string>; lines: Record<string, number> } {
  let body = 0;
  let most = 0;
  for (const [k, n] of Object.entries(w.sizes ?? {}))
    if (n > most) {
      most = n;
      body = +k;
    }
  const repeats = new Set<string>();
  const pages = w.pages ?? 0;
  if (pages >= REPEAT_MIN_PAGES)
    for (const [k, n] of Object.entries(w.lines ?? {})) if (n >= pages * REPEAT_SHARE) repeats.add(k);
  return { body, repeats, lines: w.lines ?? {} };
}

/** 2.1.3.6: the size most of the book's text is set in (0 until the book has been read). A page
 * with little text (a figure page) can't tell its own: its captions would pass for body text. */
export const bookBody = () => shape?.body ?? 0;
/** 2.1.3.6: whether a line is one the book stamps on page after page ("OceanofPDF.com"). */
export const isRepeat = (text: string) => {
  const k = lineKey(text);
  if (k.length < 6 || !shape) return false;
  const t = text.trim();
  // 2.1.3.7: a web address on its own, set on two pages or more, wherever on them: pranjal's book
  // stamps "OceanofPDF.com" at chapter ends only, too few pages for the share below
  if (URLISH.test(t)) return (shape.lines[k] ?? 0) >= 2;
  // a line that ends a sentence is the book's own, however often it comes back (a refrain, a
  // paragraph's last words); a running head ends without one
  return shape.repeats.has(k) && !/[.!?:;"”’)\]]$/.test(t);
};

const HY = '[-\\u00ad\\u2010]';
const WORDS = /\p{L}+(?:['’]\p{L}+)*/gu;
const PAIRS = /(\p{L}+)-(\p{L}+)/gu;
/** A word broken at a line end, both halves (they mustn't vouch for themselves). */
const BROKEN = new RegExp(`\\p{L}+${HY}[ \\t]*\\n\\s*\\p{L}+`, 'gu');
const TRAIL = new RegExp(`\\p{L}+${HY}\\s*$`, 'u');
const LEAD = /^\s*\p{L}+/u;

export interface TextItemLike {
  str: string;
  transform: number[];
  hasEOL?: boolean;
}

/** Adds one page's text to `acc`. `brokeBefore`: the page before ended mid-word (its first word
 * is the rest of one). Returns whether this page ends mid-word. */
export function addPage(acc: BookWords, items: TextItemLike[], brokeBefore: boolean): boolean {
  let t = '';
  let y: number | null = null;
  for (const it of items) {
    const iy = it.transform[5];
    const h = Math.abs(it.transform[3]) || 10;
    if (y !== null && it.str && Math.abs(iy - y) > h * 0.5 && !t.endsWith('\n')) t += '\n';
    t += it.str;
    if (it.str) y = iy;
    if (it.hasEOL && !t.endsWith('\n')) t += '\n';
  }
  // 2.1.3.6: sizes, and the page's short lines (each counted once a page)
  const sizes = (acc.sizes ??= {});
  for (const it of items) {
    const n = it.str.trim().length;
    const size = Math.hypot(it.transform[2], it.transform[3]);
    if (n && size > 1) {
      const k = String(Math.round(size * 2) / 2);
      sizes[k] = (sizes[k] ?? 0) + n;
    }
  }
  const lines = (acc.lines ??= {});
  const seen = new Set<string>();
  for (const line of t.split('\n')) {
    const k = lineKey(line);
    if (k.length >= 6 && line.trim().length <= 60 && !seen.has(k)) {
      seen.add(k);
      lines[k] = (lines[k] ?? 0) + 1;
    }
  }
  // a web address stamped on each page counts even when it shares a line with the text
  for (const it of items) {
    const k = lineKey(it.str);
    if (URLISH.test(it.str.trim()) && k.length >= 6 && !seen.has(k)) {
      seen.add(k);
      lines[k] = (lines[k] ?? 0) + 1;
    }
  }
  acc.pages = (acc.pages ?? 0) + 1;
  if (brokeBefore) t = t.replace(LEAD, ' ');
  const brokeAfter = TRAIL.test(t);
  t = t.replace(TRAIL, ' ').replace(BROKEN, ' ');
  for (const m of t.matchAll(PAIRS)) {
    const k = `${m[1]}-${m[2]}`.toLowerCase();
    acc.pairs[k] = (acc.pairs[k] ?? 0) + 1;
  }
  for (const m of t.matchAll(WORDS)) {
    const k = m[0].toLowerCase();
    acc.words[k] = (acc.words[k] ?? 0) + 1;
    acc.total++;
  }
  return brokeAfter;
}

/** Suffixes that are never the second half of a compound (hope-|less is hopeless). */
const SUFFIX = /^(ish|less|ness|ly|er|ers|est|ed|ing|ings|s|es|able|ible|ment|ments|ful|tion|tions|sion|ous|ive|ity|al)$/iu;

/** Whether the book says `a`-|`b` keeps its hyphen; null when there's no book list (or too short). */
export function bookKeepsHyphen(a: string, b: string): boolean | null {
  if (!book) return null;
  const joined = book.words[(a + b).toLowerCase()] ?? 0;
  const paired = book.pairs[`${a}-${b}`.toLowerCase()] ?? 0;
  if (paired > joined) return true;
  if (joined > 0) return false;
  if (SUFFIX.test(b)) return false;
  // both halves are words the book uses, and it never sets them as one
  return a.length >= 2 && b.length >= 2 && !!book.words[a.toLowerCase()] && !!book.words[b.toLowerCase()];
}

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
}

/** Fewer words than this (a short paper, a flyer) say too little: the page's own guess decides. */
export const MIN_WORDS = 3000;

let book: BookWords | null = null;
export const setBookWords = (w: BookWords | null) => void (book = w && w.total >= MIN_WORDS ? w : null);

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

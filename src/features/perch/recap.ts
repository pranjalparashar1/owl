/**
 * 2.7.6.3 Perch "So far" (pranjal: readers of dense prose forget how a chapter began by the time
 * they reach its end). The chapter's key moments from its first page up to the one being read, in
 * the author's own words, in order, each with its page. Nothing is written or invented, nothing
 * ahead of the reader is read, and it all runs in the Perch worker (no network, no model).
 *
 * How a moment is chosen:
 * 1. The pages before this one are cut into sentences (a sentence that runs over a page belongs to
 *    the page it starts on). Headings, dialogue, questions, fragments and footnote-like lines drop.
 * 2. Each sentence is scored by how central it is (TextRank over TF-IDF word overlap: a sentence
 *    that shares its words with many others carries the chapter's thread), how many of the
 *    chapter's recurring names it holds, a name's first appearance (someone or something is
 *    introduced), and verbs of something happening or being concluded. A sentence that leans on the
 *    one before it ("This meant…", "It was…") scores lower: alone, it doesn't say what "it" is.
 * 3. The chapter so far is cut into equal stretches, one moment per stretch, so the beginning is
 *    covered as well as the middle (the part a reader forgets first); a moment too like an earlier
 *    one gives way to the stretch's next best.
 */

export interface RecapBeat {
  page: number;
  text: string;
}

/** Common English words that carry no topic (kept small: scoring, not grammar). */
const STOP = new Set(
  `a about above after again against all also am an and any are as at be because been before being below between both
but by can could did do does doing down during each even ever every few for from further had has have having he her
here hers herself him himself his how i if in into is it its itself just like made make many may me might more most
much must my myself never no nor not now of off on once one only or other our ours ourselves out over own same said
say says she should so some still such than that the their theirs them themselves then there these they this those
through to too under until up upon us very was we were what when where which while who whom why will with within
without would yet you your yours yourself yourselves s t don didn wasn weren isn aren hadn hasn haven couldn wouldn
shouldn mr mrs ms dr st two three first last new old back well way thing things time times year years day days`.split(/\s+/),
);

/** Something happens, or something is found or concluded. */
const EVENTFUL =
  /\b(?:decided|decides|found|finds|discovered|discovers|realis|realiz|learn(?:ed|t|s)|revealed|reveals|announced|announces|agreed|refused|died|dies|killed|married|born|founded|launched|left|leaves|arrived|arrives|returned|returns|became|becomes|began|begins|ended|ends|won|lost|failed|succeeded|chose|chooses|bought|sold|signed|joined|quit|fired|hired|moved|met|meets|promised|confessed|admitted|betrayed|escaped|attacked|invaded|collapsed|rose|fell|grew|doubled|halved|concluded|conclude|shows|showed|argue|argues|argued|suggests|means|meant|therefore|because|so that|as a result|in short|the key|the main|crucial|critical|turning point|for the first time|finally|eventually)\b/i;

/** Opens on something the sentence before it says. */
const LEANS =
  /^(?:this|that|these|those|it|they|such|then|there|here|also|so|thus|hence|but|and|or|yet|still|instead|besides|moreover|furthermore|however|nevertheless|meanwhile|likewise|similarly|otherwise|indeed|in this|in that|at this|at that|by then|even so|after that|for this|for that)\b/i;

/** Connectives a moment reads better without, once it stands alone. */
const OPENER =
  /^(?:but|and|so|yet|still|however|moreover|furthermore|meanwhile|nevertheless|indeed|in fact|of course|after all|besides|instead|then|thus|hence|also)[,\s]+/i;

// abbreviations a full stop doesn't end a sentence after
const ABBR =
  /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|Gen|Col|Lt|Capt|Sgt|Gov|Sen|Rep|Rev|Hon|Inc|Ltd|Co|Corp|vs|etc|e\.g|i\.e|cf|al|approx|fig|no|vol|pp|ch|ed|eds|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)|\b\p{Lu})$/u;

interface Sent {
  page: number;
  text: string;
  /** position in the chapter so far, 0..1, by characters */
  at: number;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const flat = (s: string) => s.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ');

/**
 * Sentences of pages in reading order; a sentence that runs on over a page break belongs to the
 * page it starts on. `prose` is the page cleaned of furniture (Perch's `proseText`).
 */
export function chapterSentences(pages: Array<{ page: number; prose: string }>): Sent[] {
  const parts: Array<{ page: number; text: string }> = [];
  let carry: { page: number; text: string } | null = null;
  for (const { page, prose } of pages) {
    const text = flat(prose).trim();
    if (!text) continue;
    // ends: . ! ? (with closing quotes/brackets) followed by a space and a capital, quote or digit
    const re = /[.!?]+["'”’)\]]*(?=\s+["“‘(\p{Lu}\p{N}]|\s*$)/gu;
    let start = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const end = m.index + m[0].length;
      const before = text.slice(start, m.index);
      // "Dr. Smith", "J. P. Morgan", "U.S. policy": not an end
      if (m[0] === '.' && ABBR.test(before)) continue;
      const piece = text.slice(start, end).trim();
      start = end;
      if (!piece) continue;
      if (carry) {
        parts.push({ page: carry.page, text: `${carry.text} ${piece}` });
        carry = null;
      } else parts.push({ page, text: piece });
    }
    const rest = text.slice(start).trim();
    if (rest) carry = carry ? { page: carry.page, text: `${carry.text} ${rest}` } : { page, text: rest };
  }
  // the last page's unfinished sentence is left out: the reader hasn't finished it
  const total = parts.reduce((n, p) => n + p.text.length, 0) || 1;
  let run = 0;
  return parts.map((p) => {
    const s = { ...p, at: run / total };
    run += p.text.length;
    return s;
  });
}

function stem(w: string) {
  if (w.length <= 4) return w;
  return w
    .replace(/(?:ational|ation|ations)$/, 'ate')
    .replace(/(?:ies|ied)$/, 'y')
    .replace(/(?:ing|ings|edly|ed|ers|er|es|ly|ment|ments|ness)$/, '')
    .replace(/s$/, '');
}

function words(s: string): string[] {
  return (s.toLowerCase().match(/[\p{L}][\p{L}'’-]*/gu) ?? [])
    .map((w) => w.replace(/['’]s$/, '').replace(/['’-]/g, ''))
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map(stem);
}

/** Fit to be a moment on its own. */
function usable(t: string) {
  const n = t.split(/\s+/).length;
  if (n < 7 || n > 70) return false;
  if (!/^["“‘(]?[\p{Lu}\p{N}]/u.test(t)) return false; // a fragment
  if (/\?["”’]?$/.test(t)) return false; // questions set up, they don't tell
  if (/^["“‘]/.test(t) && n < 25) return false; // a line of dialogue
  const quoted = (t.match(/["“”]/g) ?? []).length;
  if (quoted >= 4) return false; // mostly dialogue
  // half a quotation: cut from the line of dialogue it's in
  if ((t.match(/"/g) ?? []).length % 2 || (t.match(/“/g) ?? []).length !== (t.match(/”/g) ?? []).length) return false;
  if (/^[^"“]*[,!?]["”’]\s/.test(t)) return false; // ends someone's words: '…," said Anna'
  if (/^(?:figure|fig\.|table|chart|source|note|see|photo|image)\b/i.test(t)) return false; // captions
  if ((t.match(/\d/g) ?? []).length > t.length * 0.15) return false; // a row of figures
  if (/(?:\.{3,}|…)\s*\d+\s*$/.test(t)) return false; // a contents line
  return true;
}

/** How many moments: one per page read, two at least, nine at most. */
export function beatCount(pagesRead: number, sentences: number) {
  return Math.max(0, Math.min(9, Math.max(2, pagesRead), Math.floor(sentences / 3)));
}

function cosine(a: Map<string, number>, b: Map<string, number>, na: number, nb: number) {
  if (!na || !nb) return 0;
  let dot = 0;
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  for (const [k, v] of small) {
    const w = big.get(k);
    if (w) dot += v * w;
  }
  return dot / (na * nb);
}

/** Moments shorter than this many characters are left whole. */
const LONG = 230;

/** A long moment, cut at a clause boundary, and its leaning connective dropped. */
export function tidy(t: string): string {
  let s = t.replace(OPENER, '');
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (s.length <= LONG) return s;
  const cut = s.slice(0, LONG);
  const at = Math.max(cut.lastIndexOf('; '), cut.lastIndexOf(', '), cut.lastIndexOf(' – '), cut.lastIndexOf(' — '));
  const body = at > LONG * 0.55 ? cut.slice(0, at) : cut.slice(0, cut.lastIndexOf(' '));
  return `${body.replace(/[\s,;:–—-]+$/, '')}…`;
}

/**
 * The chapter's moments so far. `pages` are in reading order and end with the page *before* the
 * one being read; `names` are the chapter's recurring names (Perch's chapter list, most first).
 */
export function recap(pages: Array<{ page: number; prose: string }>, names: string[] = []): RecapBeat[] {
  const all = chapterSentences(pages);
  const cand = all.filter((s) => usable(s.text));
  const want = beatCount(new Set(pages.filter((p) => p.prose.trim()).map((p) => p.page)).size, cand.length);
  if (!want || !cand.length) return [];

  // TF-IDF vectors
  const toks = cand.map((s) => words(s.text));
  const df = new Map<string, number>();
  for (const t of toks) for (const w of new Set(t)) df.set(w, (df.get(w) ?? 0) + 1);
  const N = cand.length;
  const vecs = toks.map((t) => {
    const tf = new Map<string, number>();
    for (const w of t) tf.set(w, (tf.get(w) ?? 0) + 1);
    const v = new Map<string, number>();
    let norm = 0;
    for (const [w, n] of tf) {
      // a word in one sentence only says nothing about the thread; in all of them, nothing either
      const d = df.get(w) ?? 1;
      const x = (1 + Math.log(n)) * Math.log((N + 1) / d) * (d > 1 ? 1 : 0.35);
      v.set(w, x);
      norm += x * x;
    }
    return { v, norm: Math.sqrt(norm) };
  });

  // TextRank (weighted PageRank over sentence similarity), a sparse graph so 600 sentences stay fast
  const edges: Array<Array<[number, number]>> = cand.map(() => []);
  for (let i = 0; i < N; i++)
    for (let j = i + 1; j < N; j++) {
      const w = cosine(vecs[i].v, vecs[j].v, vecs[i].norm, vecs[j].norm);
      if (w > 0.04) {
        edges[i].push([j, w]);
        edges[j].push([i, w]);
      }
    }
  const out = edges.map((e) => e.reduce((n, [, w]) => n + w, 0));
  let rank = new Array<number>(N).fill(1);
  for (let it = 0; it < 30; it++) {
    const next = new Array<number>(N).fill(0.15);
    for (let j = 0; j < N; j++) {
      if (!out[j]) continue;
      const share = (0.85 * rank[j]) / out[j];
      for (const [i, w] of edges[j]) next[i] += share * w;
    }
    rank = next;
  }
  const maxRank = Math.max(...rank) || 1;

  // the chapter's recurring names, and where each first appears
  const nameRes = names
    .slice(0, 24)
    .filter((n) => n.length > 1)
    .map((n, i) => {
      // a full name also stands as its surname ("Reyne redrew the plans")
      const words = n.split(' ');
      const last = words[words.length - 1];
      const alt = words.length > 1 && /^\p{Lu}\p{Ll}{2,}$/u.test(last) ? `|${esc(last)}` : '';
      return { re: new RegExp(String.raw`(?<![\p{L}])(?:${esc(n)}${alt})(?![\p{L}])`, 'u'), weight: 1 - i / 30 };
    });
  const firstSeen = new Map<number, number>();
  nameRes.forEach((n, k) => {
    const i = cand.findIndex((s) => n.re.test(s.text));
    if (i >= 0 && !firstSeen.has(i)) firstSeen.set(i, k);
  });

  const score = cand.map((s, i) => {
    let x = rank[i] / maxRank;
    let held = 0;
    for (const n of nameRes) if (n.re.test(s.text)) held += n.weight;
    x += Math.min(held, 2.2) * 0.22;
    if (firstSeen.has(i)) x += 0.45 * nameRes[firstSeen.get(i)!].weight;
    // "The cost he gave…": who "he" is was in another sentence
    const head = s.text.split(/\s+/).slice(0, 6).join(' ');
    if (/\b(?:he|she|they|him|her|them|it)\b/.test(head) && !nameRes.some((n) => n.re.test(head))) x -= 0.15;
    if (EVENTFUL.test(s.text)) x += 0.18;
    // someone introduced: "The engineer was Tomas Reyne, …", "Silas Crane, a timber merchant, …"
    if (
      /^(?:The|A|An|His|Her|Their)\s[\p{Ll}\s-]{2,40}\s(?:was|is)\s\p{Lu}|^\p{Lu}\p{Ll}+(?:\s\p{Lu}\p{Ll}+)+,\s(?:a|an|the)\s/u.test(
        s.text,
      )
    )
      x += 0.2;
    if (LEANS.test(s.text)) x -= 0.32;
    else if (/^(?:he|she|we|i|you)\b/i.test(s.text)) x -= 0.08;
    const n = s.text.split(/\s+/).length;
    if (n < 11) x -= 0.15;
    if (n > 45) x -= 0.12;
    if (/[“”"]/.test(s.text)) x -= 0.1;
    return x;
  });

  // one moment per equal stretch of the chapter so far; too like an earlier pick, the next best
  const picks: number[] = [];
  const take = Math.min(want, N);
  for (let k = 0; k < take; k++) {
    const lo = k / take;
    const hi = (k + 1) / take;
    const inStretch = cand
      .map((_, i) => i)
      .filter((i) => cand[i].at >= lo && (cand[i].at < hi || (k === take - 1 && cand[i].at <= 1)))
      .sort((a, b) => score[b] - score[a]);
    const pick = inStretch.find((i) => picks.every((p) => cosine(vecs[i].v, vecs[p].v, vecs[i].norm, vecs[p].norm) < 0.45));
    if (pick !== undefined) picks.push(pick);
  }
  picks.sort((a, b) => a - b);
  return picks.map((i) => ({ page: cand[i].page, text: tidy(cand[i].text) }));
}

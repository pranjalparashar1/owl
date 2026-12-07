/// <reference lib="webworker" />
/**
 * 2.6 Perch: who and what a page names, off the main thread. Text in, names out: no pdf.js here
 * (the reader hands over the page's text, so Classic, Spread and EPUB all work the same and no
 * second copy of the PDF is held). compromise (rule-based, no model) tags people, places and
 * organisations; a capitalisation heuristic catches coined terms and acronyms ("Bumpgate", "CUDA").
 * Rebuilt from X-Ray's worker (23927ca, docs/Perch.md). Loaded only on the first Owl button tap.
 */
import nlp from 'compromise';
import { capitalisedTerms, isStopWord, proseText, sentences } from '../lib/terms';
import type { EntityKind } from '../types';
import { recap, type RecapBeat } from '../features/perch/recap';

export interface ExtractedEntity {
  key: string;
  label: string;
  kind: EntityKind;
  count: number;
  sentence: string;
}

export type PerchRequest =
  | { id: number; type: 'pages'; book: string; pages: Array<{ page: number; text: string }> }
  /** 2.6.1: a chapter so far, page by page; `hints` = the book's title and author */
  | { id: number; type: 'chapter'; book: string; pages: Array<{ page: number; text: string }>; hints: string[] };

/** 2.6.1: a name across a chapter: how often, on how many pages */
export interface ChapterEntity {
  label: string;
  kind: EntityKind;
  count: number;
  pages: number;
}

export type PerchResponse =
  /** 2.7.6.3: `recap`, the chapter's moments before the page being read (see recap.ts) */
  | { id: number; type: 'chapter'; entities: ChapterEntity[]; recap: RecapBeat[] }
  | { id: number; type: 'pages'; pages: Array<{ page: number; entities: ExtractedEntity[] }> }
  | { id: number; type: 'error'; message: string };

const clean = (s: string) =>
  s
    .replace(/['’]s\b/gu, '')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const KIN =
  'brother|sister|father|mother|son|daughter|wife|husband|cousin|uncle|aunt|grandfather|grandmother|nephew|niece|friend|girlfriend|boyfriend|fiancée?|partner|colleague|boss|mentor|rival';
const SAID = 'said|says|told|asked|wrote|thought|replied|recalled|remembered|laughed|smiled|shouted|whispered|insisted';
const PERSON_CUE = (label: string) =>
  new RegExp(String.raw`\b(?:(?:${KIN})\s+${esc(label)}\b|${esc(label)}\s+(?:${SAID})\b|(?:${SAID})\s+${esc(label)}\b)`, 'i');

const KIND_RANK: Record<EntityKind, number> = { person: 0, place: 1, org: 2, event: 3, term: 4 };

/** 2.6.1: a name that is something that happened ("World War II", "Bumpgate", "the 2012 Olympics") */
const EVENT =
  /\b(?:wars?|battle|revolution|crisis|conference|summit|olympics|games|cup|championship|election|treaty|accords?|festival|expo|awards?|prize|ceremony|massacre|riots?|strike|trial|depression|recession|rebellion|uprising|revolt|pandemic|epidemic|earthquake|hurricane|disaster|crash|launch|expedition|siege|invasion|coup|scandal|affair|keynote|ipo|blitz|landings?)\b|\w{3,}gate$/i;

export function extract(pageText: string): ExtractedEntity[] {
  // one line: a name wrapped across lines ("Jensen / Huang") is still one name, and a capital at
  // a wrapped line's start isn't taken for a sentence start (proseText already ended the headings)
  const text = proseText(pageText).replace(/\s*\n\s*/g, ' ');
  if (!text.trim()) return [];
  const doc = nlp(text);
  const tagged = new Map<string, EntityKind>();
  const tag = (list: string[], kind: EntityKind) => {
    for (const raw of list) {
      const l = clean(raw);
      const key = l.toLowerCase();
      // 2.6.1: a name ends on a capital too ("Netscape IPO investors" is not one)
      const last = l.split(' ').pop() ?? '';
      if (l.length > 1 && /^\p{Lu}/u.test(l) && /^[\p{Lu}\p{N}]/u.test(last) && !isStopWord(l))
        tagged.set(key, tagged.get(key) ?? kind);
    }
  };
  tag(doc.people().out('array') as string[], 'person');
  tag(doc.places().out('array') as string[], 'place');
  tag(doc.organizations().out('array') as string[], 'org');
  // compromise takes "Santa Clara" for a person (Clara is a first name): a name you can be "in"
  // is a place ("an office in Santa Clara"), unless it's someone's ("in Larry Ellison's view")
  for (const [key, kind] of tagged)
    if (
      kind === 'person' &&
      new RegExp(String.raw`\b(?:in|near|outside|across|throughout) ${esc(key)}\b(?!['’]s)`, 'i').test(text)
    )
      tagged.set(key, 'place');

  const out = new Map<string, Omit<ExtractedEntity, 'sentence'>>();
  for (const t of capitalisedTerms(text)) {
    const key = t.label.toLowerCase();
    if (/^\d/.test(key)) continue;
    let kind: EntityKind = tagged.get(key) ?? 'term';
    if (kind === 'term') {
      // a partial overlap is weaker evidence: a place or organisation beats a person ("Santa Clara")
      const near = [...tagged].filter(([k]) => key.includes(k) || k.includes(key)).map(([, v]) => v);
      kind = (['place', 'org', 'person'] as const).find((k) => near.includes(k)) ?? 'term';
    }
    out.set(key, { key, label: t.label, kind, count: t.count });
  }
  const lower = text.toLowerCase();
  for (const [key, kind] of tagged) {
    if (out.has(key) || [...out.keys()].some((k) => k.includes(key) || key.includes(k))) continue;
    const count = lower.split(key).length - 1;
    if (!count) continue;
    const at = lower.indexOf(key);
    out.set(key, { key, label: text.slice(at, at + key.length), kind, count });
  }

  for (const e of out.values()) {
    if ((e.kind === 'term' || e.kind === 'org') && EVENT.test(e.label)) e.kind = 'event';
    // 2.6.1: "his brother Kimbal", "Kimbal said": a person, whatever the tagger knew
    else if (e.kind === 'term' && !/\p{Lu}{2}/u.test(e.label) && PERSON_CUE(e.label).test(text)) e.kind = 'person';
  }

  const sents = sentences(text);
  return [...out.values()]
    .map((e) => ({ ...e, sentence: firstSentence(sents, e.label) }))
    .sort((a, b) => b.count - a.count || KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.label.localeCompare(b.label));
}

function firstSentence(sents: string[], label: string) {
  const s = sents.find((x) => x.includes(label)) ?? '';
  return s.length > 280 ? `${s.slice(0, 277).trimEnd()}…` : s;
}

/** Pages already read, so the next tap a page on reads one new page (key: page and text length). */
const pageCache = new Map<string, ExtractedEntity[]>();
function extractCached(page: number, text: string) {
  const key = `${page}:${text.length}`;
  let hit = pageCache.get(key);
  if (!hit) {
    hit = extract(text);
    if (pageCache.size > 400) pageCache.clear();
    pageCache.set(key, hit);
  }
  return hit;
}

/**
 * 2.6.1: single names this book is known to use (a surname or first name seen mid-sentence, or
 * part of a full name), so "Musk founded Zip2" counts "Musk" though a capital at a sentence's
 * start is otherwise taken for an ordinary word. Kept per book while the worker lives.
 */
const known = new Map<string, { label: string; kind: EntityKind }>();
let knownBook = '';
function knowBook(book: string) {
  if (book === knownBook) return;
  known.clear();
  knownBook = book;
}
const nameWord = (w: string) => /^\p{Lu}\p{Ll}[\p{L}'’-]+$/u.test(w) && !isStopWord(w);
function learn(label: string, kind: EntityKind) {
  const words = label.split(' ');
  if (words.length === 1) {
    if ((kind === 'person' || kind === 'term') && nameWord(label) && !known.has(label.toLowerCase()))
      known.set(label.toLowerCase(), { label, kind });
  } else if (kind === 'person') {
    for (const w of [words[0], words[words.length - 1]])
      if (nameWord(w)) known.set(w.toLowerCase(), { label: w, kind: 'person' });
  }
}
/** A page's entities plus the known single names it mentions, wherever they stand. */
function withKnown(pageText: string, entities: ExtractedEntity[]): ExtractedEntity[] {
  if (!known.size) return entities;
  // the longer names on the page don't count again as their parts ("Elon Musk" isn't a "Musk")
  let text = proseText(pageText).replace(/\s*\n\s*/g, ' ');
  for (const e of entities) if (e.label.includes(' ')) text = text.split(e.label).join(' ');
  const out = [...entities];
  let sents: string[] | null = null;
  for (const [key, { label, kind }] of known) {
    const n = text.match(new RegExp(String.raw`(?<![\p{L}])${esc(label)}(?![\p{L}])`, 'gu'))?.length ?? 0;
    if (!n) continue;
    const has = out.find((e) => e.key === key);
    if (has) has.count = Math.max(has.count, n);
    else out.push({ key, label, kind, count: n, sentence: firstSentence((sents ??= sentences(text)), label) });
  }
  return out;
}

/**
 * Full names in the book's title and author line ("Elon Musk" by Walter Isaacson): what the
 * tagger calls people, or a title or author that is just two or three capitalised words.
 */
function hintPeople(hints: string[]): string[] {
  const out: string[] = [];
  for (const h of hints) {
    for (const raw of nlp(h).people().out('array') as string[]) {
      const l = clean(raw);
      if (l.includes(' ')) out.push(l);
    }
    const whole = clean(h.split(/[:;,(–—]/)[0]);
    const words = whole.split(' ');
    if (words.length >= 2 && words.length <= 3 && words.every((w) => /^\p{Lu}[\p{Ll}'’.-]+$/u.test(w) && !isStopWord(w)))
      out.push(whole);
  }
  return out;
}

/**
 * 2.6.1: the names of a chapter so far. Each page is read on its own and added up; then a lone
 * surname or first name joins the full name it stands for in this book ("Musk" -> "Elon Musk",
 * so a tap never opens the article on musk the scent): the most mentioned full name with that
 * word in the chapter, else a full name from the title or author line.
 */
export function chapter(book: string, pages: Array<{ page: number; text: string }>, hints: string[]): ChapterEntity[] {
  knowBook(book);
  const hinted = hintPeople(hints);
  for (const h of hinted) learn(h, 'person');
  const each = pages.map((p) => ({ p, es: extractCached(p.page, p.text) }));
  for (const { es } of each) for (const e of es) learn(e.label, e.kind);
  const all = new Map<string, ChapterEntity>();
  for (const { p, es } of each) {
    for (const e of withKnown(p.text, es)) {
      const cur = all.get(e.key);
      if (!cur) all.set(e.key, { label: e.label, kind: e.kind, count: e.count, pages: 1 });
      else {
        cur.count += e.count;
        cur.pages++;
        if (cur.kind === 'term' && e.kind !== 'term') cur.kind = e.kind;
      }
    }
  }
  const people = [...all].filter(([k, e]) => e.kind === 'person' && k.includes(' '));
  for (const [key, e] of [...all]) {
    if (key.includes(' ') || (e.kind !== 'person' && e.kind !== 'term')) continue;
    const holds = (k: string) => {
      const w = k.toLowerCase().split(' ');
      return w[w.length - 1] === key || w[0] === key;
    };
    const full = people.filter(([k]) => holds(k)).sort((a, b) => b[1].count - a[1].count)[0];
    if (full) {
      full[1].count += e.count;
      full[1].pages = Math.max(full[1].pages, e.pages);
      all.delete(key);
      continue;
    }
    const name = hinted.find(holds);
    if (name && !all.has(name.toLowerCase())) {
      all.set(name.toLowerCase(), { label: name, kind: 'person', count: e.count, pages: e.pages });
      all.delete(key);
    }
  }
  return [...all.values()].sort(
    (a, b) => b.pages - a.pages || b.count - a.count || KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.label.localeCompare(b.label),
  );
}

self.onmessage = (e: MessageEvent<PerchRequest>) => {
  const req = e.data;
  try {
    if (req.type === 'chapter') {
      const entities = chapter(req.book, req.pages, req.hints);
      // 2.7.6.3: the moments so far, from the pages before this one (the reader is on the last)
      const here = Math.max(...req.pages.map((p) => p.page));
      const before = req.pages
        .filter((p) => p.page < here)
        .sort((a, b) => a.page - b.page)
        .map((p) => ({ page: p.page, prose: proseText(p.text) }));
      const names = entities.filter((e) => e.kind !== 'term' || e.pages > 1).map((e) => e.label);
      self.postMessage({ id: req.id, type: 'chapter', entities, recap: recap(before, names) } satisfies PerchResponse);
    } else {
      // the book index, in page order: names learnt on earlier pages count where a sentence starts with them
      knowBook(req.book);
      const each = req.pages.map((p) => ({ p, es: extract(p.text) }));
      for (const { es } of each) for (const e of es) learn(e.label, e.kind);
      self.postMessage({
        id: req.id,
        type: 'pages',
        pages: each.map(({ p, es }) => ({ page: p.page, entities: withKnown(p.text, es) })),
      } satisfies PerchResponse);
    }
  } catch (err) {
    self.postMessage({ id: req.id, type: 'error', message: String(err) } satisfies PerchResponse);
  }
};

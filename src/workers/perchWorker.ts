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

export interface ExtractedEntity {
  key: string;
  label: string;
  kind: EntityKind;
  count: number;
  sentence: string;
}

export type PerchRequest =
  { id: number; type: 'page'; text: string } | { id: number; type: 'pages'; pages: Array<{ page: number; text: string }> };

export type PerchResponse =
  | { id: number; type: 'page'; entities: ExtractedEntity[] }
  | { id: number; type: 'pages'; pages: Array<{ page: number; entities: ExtractedEntity[] }> }
  | { id: number; type: 'error'; message: string };

const clean = (s: string) =>
  s
    .replace(/['’]s\b/gu, '')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const KIND_RANK: Record<EntityKind, number> = { person: 0, place: 1, org: 2, term: 3 };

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
      if (l.length > 1 && /^\p{Lu}/u.test(l) && !isStopWord(l)) tagged.set(key, tagged.get(key) ?? kind);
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
    if (out.has(key) || [...out.keys()].some((k) => k.includes(key))) continue;
    const count = lower.split(key).length - 1;
    if (!count) continue;
    const at = lower.indexOf(key);
    out.set(key, { key, label: text.slice(at, at + key.length), kind, count });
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

self.onmessage = (e: MessageEvent<PerchRequest>) => {
  const req = e.data;
  try {
    if (req.type === 'page') self.postMessage({ id: req.id, type: 'page', entities: extract(req.text) } satisfies PerchResponse);
    else
      self.postMessage({
        id: req.id,
        type: 'pages',
        pages: req.pages.map((p) => ({ page: p.page, entities: extract(p.text) })),
      } satisfies PerchResponse);
  } catch (err) {
    self.postMessage({ id: req.id, type: 'error', message: String(err) } satisfies PerchResponse);
  }
};

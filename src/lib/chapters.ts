import type { OutlineItem } from '../components/readerTypes';

/** The outline's chapter level: the shallowest with more than one entry (skips a single "book" root). */
export function chapterLevel(items: OutlineItem[]): OutlineItem[] {
  if (!items.length) return [];
  const depths = [...new Set(items.map((i) => i.depth))].sort((a, b) => a - b);
  const depth = depths.find((d) => items.filter((i) => i.depth === d).length > 1) ?? depths[0];
  return items.filter((i) => i.depth === depth);
}

/** 2.1.3.3: the chapter a page is in (its outline title), for the scrub card; null before the first. */
export function chapterTitleAt(level: OutlineItem[], page: number): string | null {
  let at: OutlineItem | null = null;
  for (const c of level) if (c.page <= page) at = c;
  return at?.title.trim() || null;
}

/** Front and back matter: named, never numbered. */
const MATTER =
  /^(cover|title|half title|copyright|contents|table of contents|dedication|epigraph|prologue|preface|foreword|introduction|author'?s note|note on|epilogue|afterword|acknowledg|notes|sources|bibliography|index|about the author|also by|photo|illustration|credits|appendix)/i;
const NAMED = /^\s*(?:chapter|ch\.)\s+([0-9]+|[a-z-]+)\b/i; // "Chapter 12: …", "Chapter One"
const BARE = /^\s*([0-9]{1,3})(?=[\s.:)]|$)|^\s*([IVXLC]{1,7})(?=[.:)]|\s*$)/; // "12 Adventurer", "XII."
const PART = /^\s*(?:part|book)\s+([0-9]+|[IVXLC]+|[a-z]+)\b/i; // "Part II: …" stays a part

/**
 * The title bar's label (2.0.3): "Chapter 12" for the chapter you're in, from the outline. The
 * number comes from the chapter's own title when it has one ("Chapter 12: …", "12 Adventurer");
 * when no chapter is numbered, chapters are counted in order, skipping front and back matter,
 * which shows its own name ("Prologue"), and parts stay parts ("Part II"). Null, so the bar shows
 * the book's title, without an outline and on the cover, contents and such before chapter one.
 */
export function chapterLabel(items: OutlineItem[], page: number): string | null {
  if (!items.length) return null;
  const level = chapterLevel(items);
  let at = -1;
  level.forEach((c, i) => {
    if (c.page <= page) at = i;
  });
  if (at < 0) return null;
  const title = level[at].title.trim();
  // cover, contents and the like before the first chapter: the book's own title reads better
  const first = level.findIndex((c) => !MATTER.test(c.title.trim()));
  if (MATTER.test(title) && (first < 0 || at < first) && !/^(prologue|preface|foreword|introduction)/i.test(title)) return null;
  const part = PART.exec(title);
  if (part) return part[0].trim();
  const named = NAMED.exec(title);
  if (named) return `Chapter ${named[1]}`;
  const bare = BARE.exec(title);
  if (bare) return `Chapter ${bare[1] ?? bare[2]}`;
  if (MATTER.test(title) || level.some((c) => NAMED.test(c.title) || BARE.test(c.title))) return title;
  const counted = level.filter((c) => !MATTER.test(c.title.trim()) && !PART.test(c.title));
  return `Chapter ${counted.indexOf(level[at]) + 1}`;
}

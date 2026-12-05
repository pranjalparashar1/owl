/**
 * 2.6 Perch "In this book": one line above a lookup of a name the book mentions, "p. 88 · 6 pages".
 * A tap opens the first mention and a pill per page; a pill closes the drawer and goes there (the
 * back chip returns).
 */
import { useState } from 'react';
import type { BookEntity, PerchRecord } from '../../types';
import { ChevronDown } from '../../components/icons';

const PILLS = 24;

/**
 * The book's entry for a looked-up name, if the book mentions it. 2.6.1: a full name takes in its
 * lone surname and first name too ("Elon Musk" counts the pages that say only "Musk").
 */
export function findEntity(record: PerchRecord | null | undefined, query: string): BookEntity | undefined {
  if (!record) return undefined;
  const q = query
    .trim()
    .toLowerCase()
    .replace(/['’]s$/, '');
  const e = record.entities[q];
  const words = q.split(/\s+/);
  if (words.length < 2 || (e && e.kind !== 'person' && e.kind !== 'term')) return e;
  const parts = [words[0], words[words.length - 1]]
    .map((w) => record.entities[w])
    .filter((x): x is BookEntity => !!x && (x.kind === 'person' || x.kind === 'term'));
  if (!parts.length) return e;
  const all = [e, ...parts].filter((x): x is BookEntity => !!x);
  const pages = [...new Set(all.flatMap((x) => x.pages))].sort((a, b) => a - b);
  const first = all.reduce((a, b) => (b.firstPage < a.firstPage ? b : a));
  return { label: e?.label ?? query, kind: 'person', pages, firstPage: pages[0], firstSentence: first.firstSentence };
}

export default function InThisBook({
  record,
  query,
  onJump,
}: {
  record: PerchRecord;
  query: string;
  onJump: (page: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const e = findEntity(record, query);
  if (!e) return null;
  const n = e.pages.length;
  // still reading the book: the count is what's read so far
  const sofar = record.indexedPages < record.totalPages ? ' so far' : '';
  const pages = all ? e.pages : e.pages.slice(0, PILLS);
  return (
    <div className="px-4 pt-2">
      <button
        data-part="In this book"
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-fill px-4 py-2.5 text-left text-[14px] active:bg-fill-strong"
      >
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium">p. {e.firstPage}</span>
          <span className="text-muted">
            {' '}
            · {n} {n === 1 ? 'page' : 'pages'}
            {sofar}
          </span>
        </span>
        <ChevronDown
          size={13}
          className="shrink-0 text-muted"
          style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 300ms var(--ease-ios)' }}
        />
      </button>
      {open && (
        <div className="px-1 pt-3">
          {e.firstSentence && <p className="font-serif text-[15px] leading-snug">“{e.firstSentence}”</p>}
          <div className="mt-1 flex flex-wrap gap-x-1.5">
            {pages.map((p) => (
              <button
                data-part="Page pill"
                key={p}
                type="button"
                onClick={() => onJump(p)}
                className="group flex h-11 min-w-11 items-center justify-center"
                aria-label={`Go to page ${p}`}
              >
                <span className="h-8 min-w-10 rounded-full bg-fill px-3 text-center text-[13px] leading-8 font-medium tabular-nums group-active:bg-fill-strong">
                  {p}
                </span>
              </button>
            ))}
            {!all && n > PILLS && (
              <button
                data-part="Page pill"
                type="button"
                onClick={() => setAll(true)}
                className="h-11 rounded-full px-3 text-[13px] font-medium text-muted active:opacity-50"
              >
                +{n - PILLS}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

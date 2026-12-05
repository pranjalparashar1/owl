/**
 * 2.6 Perch "In this book": the whole book, 10 pages a batch. Text comes from the reader's idle
 * path (Classic: the render queue's idle slot, which waits out every scroll, fling and pinch;
 * Spread and EPUB: text only, never a page layout), names from the worker, and the record is
 * checkpointed after every batch so it carries on where it stopped next time.
 */
import { getPerch, putPerch } from '../../db/libraryDb';
import type { BookEntity, PerchRecord } from '../../types';
import { extractPages, type ExtractedEntity } from './client';

const BATCH = 10;
/** Past this, terms seen on only one page are dropped (keeps a long book's record small). */
const MAX_ENTITIES = 6000;
/** A breath between pages, so a page turn never waits on the index. */
const BREATH_MS = 30;

export interface IndexerOptions {
  bookId: string;
  totalPages: number;
  flow?: string;
  /** A page's text, read when the reader is idle. Rejects if the reader went away. */
  getText: (page: number) => Promise<string>;
  onProgress: (record: PerchRecord) => void;
}

export function startIndexing(opts: IndexerOptions): () => void {
  let stopped = false;
  (async () => {
    const saved = await getPerch(opts.bookId).catch(() => undefined);
    const record: PerchRecord =
      saved && saved.totalPages === opts.totalPages && saved.flow === opts.flow
        ? saved
        : {
            bookId: opts.bookId,
            indexedPages: 0,
            totalPages: opts.totalPages,
            flow: opts.flow,
            entities: {},
            updatedAt: Date.now(),
          };
    opts.onProgress({ ...record });
    while (!stopped && record.indexedPages < record.totalPages) {
      const from = record.indexedPages + 1;
      const to = Math.min(record.totalPages, from + BATCH - 1);
      const pages: Array<{ page: number; text: string }> = [];
      for (let p = from; p <= to; p++) {
        pages.push({ page: p, text: await opts.getText(p).catch(() => '') });
        if (stopped) return;
        await new Promise((r) => setTimeout(r, BREATH_MS));
      }
      const results = await extractPages(pages);
      if (stopped) return;
      for (const { page, entities } of results) merge(record.entities, page, entities);
      prune(record.entities);
      record.indexedPages = to;
      record.updatedAt = Date.now();
      await putPerch(record);
      if (stopped) return;
      opts.onProgress({ ...record });
    }
  })().catch(() => {
    /* the reader closed mid-batch, or storage failed: the last checkpoint stands */
  });
  return () => {
    stopped = true;
  };
}

function merge(index: Record<string, BookEntity>, page: number, entities: ExtractedEntity[]) {
  for (const e of entities) {
    const cur = index[e.key];
    if (!cur) {
      index[e.key] = { label: e.label, kind: e.kind, pages: [page], firstPage: page, firstSentence: e.sentence };
      continue;
    }
    if (cur.pages[cur.pages.length - 1] !== page) cur.pages.push(page);
    if (cur.kind === 'term' && e.kind !== 'term') cur.kind = e.kind;
  }
}

function prune(index: Record<string, BookEntity>) {
  const keys = Object.keys(index);
  if (keys.length <= MAX_ENTITIES) return;
  for (const k of keys) if (index[k].pages.length === 1 && index[k].kind === 'term') delete index[k];
}

/** The book's entry for a looked-up name, if the book mentions it. */
export function findEntity(record: PerchRecord | null | undefined, query: string): BookEntity | undefined {
  if (!record) return undefined;
  const q = query.trim().toLowerCase();
  return record.entities[q] ?? record.entities[q.replace(/['’]s$/, '')];
}

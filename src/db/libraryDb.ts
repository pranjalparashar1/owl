import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BookRecord, ClipRecord, LookupResult, ReadingProgress } from '../types';

interface OwlDB extends DBSchema {
  books: { key: string; value: BookRecord };
  files: { key: string; value: { bookId: string; data: ArrayBuffer; name: string; type: string } };
  lookupCache: { key: string; value: LookupResult & { key: string; usedAt?: number } };
  clips: { key: string; value: ClipRecord; indexes: { bookId: string } };
  /** 1.9.1: a small stand-in image of every page, per theme, so a fling never shows a blank page. */
  thumbs: { key: string; value: ThumbRecord; indexes: { bookId: string; bookTheme: [string, string] } };
}

export interface ThumbRecord {
  key: string; // `${bookId}|${theme}|${page}`
  bookId: string;
  theme: string;
  page: number;
  blob: Blob;
}

let dbPromise: Promise<IDBPDatabase<OwlDB>> | null = null;

function db() {
  // v1: books, files, lookupCache. v3 (1.7): clips. v4 (1.8.4): deletes the 1.6.1 page-index store
  // left by older installs (see docs/Perch.md). v5 (1.9.1): page thumbs. Books, files, saved
  // lookups and clips are never touched.
  dbPromise ??= openDB<OwlDB>('owlreader', 5, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('books', { keyPath: 'id' });
        d.createObjectStore('files', { keyPath: 'bookId' });
        d.createObjectStore('lookupCache', { keyPath: 'key' });
      }
      if (oldVersion < 3) d.createObjectStore('clips', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      if (oldVersion < 5) {
        const t = d.createObjectStore('thumbs', { keyPath: 'key' });
        t.createIndex('bookId', 'bookId');
        t.createIndex('bookTheme', ['bookId', 'theme']);
      }
      // idb's typed schema no longer knows the store, hence the cast
      if ((d.objectStoreNames as DOMStringList).contains('bookIndex'))
        (d as unknown as IDBDatabase).deleteObjectStore('bookIndex');
    },
    // another tab (or a test) holding an older connection mustn't block the upgrade forever
    blocking() {
      dbPromise?.then((d) => d.close());
      dbPromise = null;
    },
  });
  return dbPromise;
}

export async function listBooks(): Promise<BookRecord[]> {
  const books = await (await db()).getAll('books');
  return books.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}

export async function getBook(id: string) {
  return (await db()).get('books', id);
}

/** Stores metadata and the raw file in one transaction. ArrayBuffers are used instead of
 * Blobs because Blob storage in IndexedDB has historically been unreliable on iOS Safari. */
export async function addBook(book: BookRecord, file: { data: ArrayBuffer; name: string; type: string }) {
  const d = await db();
  const tx = d.transaction(['books', 'files'], 'readwrite');
  await Promise.all([tx.objectStore('books').put(book), tx.objectStore('files').put({ bookId: book.id, ...file }), tx.done]);
}

export async function getBookFile(bookId: string) {
  return (await db()).get('files', bookId);
}

export async function deleteBook(bookId: string) {
  const d = await db();
  // one transaction: a book never outlives its file or its clips
  const tx = d.transaction(['books', 'files', 'clips', 'thumbs'], 'readwrite');
  const clipKeys = await tx.objectStore('clips').index('bookId').getAllKeys(bookId);
  const thumbKeys = await tx.objectStore('thumbs').index('bookId').getAllKeys(bookId);
  await Promise.all([
    tx.objectStore('books').delete(bookId),
    tx.objectStore('files').delete(bookId),
    ...clipKeys.map((k) => tx.objectStore('clips').delete(k)),
    ...thumbKeys.map((k) => tx.objectStore('thumbs').delete(k)),
    tx.done,
  ]);
}

export async function listClips(bookId: string): Promise<ClipRecord[]> {
  const clips = await (await db()).getAllFromIndex('clips', 'bookId', bookId);
  return clips.sort((a, b) => b.createdAt - a.createdAt);
}

export async function putClip(clip: ClipRecord) {
  await (await db()).put('clips', clip);
}

export async function deleteClip(id: string) {
  await (await db()).delete('clips', id);
}

export async function updateProgress(bookId: string, progress: ReadingProgress) {
  const d = await db();
  const tx = d.transaction('books', 'readwrite');
  const book = await tx.store.get(bookId);
  if (book) await tx.store.put({ ...book, progress: { ...book.progress, ...progress } });
  await tx.done;
}

export async function touchBook(bookId: string) {
  const d = await db();
  const tx = d.transaction('books', 'readwrite');
  const book = await tx.store.get(bookId);
  if (book) await tx.store.put({ ...book, lastOpenedAt: Date.now() });
  await tx.done;
}

/** Most lookups kept; the least recently used go first. */
export const LOOKUP_CACHE_MAX = 500;

export async function getCachedLookup(key: string): Promise<LookupResult | undefined> {
  const d = await db();
  const hit = await d.get('lookupCache', key);
  if (!hit) return undefined;
  // mark as used for the LRU cap (best effort, doesn't block the lookup)
  d.put('lookupCache', { ...hit, usedAt: Date.now() }).catch(() => {});
  const { key: _k, usedAt: _u, ...result } = hit;
  return result;
}

export async function putCachedLookup(key: string, result: LookupResult) {
  const d = await db();
  await d.put('lookupCache', { ...result, key, usedAt: Date.now() });
  if ((await d.count('lookupCache')) > LOOKUP_CACHE_MAX) await pruneLookups(d);
}

async function pruneLookups(d: IDBPDatabase<OwlDB>) {
  const tx = d.transaction('lookupCache', 'readwrite');
  const all: Array<[string, number]> = [];
  for (let c = await tx.store.openCursor(); c; c = await c.continue()) all.push([c.key, c.value.usedAt ?? c.value.cachedAt ?? 0]);
  all.sort((a, b) => a[1] - b[1]);
  await Promise.all(all.slice(0, all.length - LOOKUP_CACHE_MAX).map(([k]) => tx.store.delete(k)));
  await tx.done;
}

let persistRequested = false;
/** Ask the browser to keep our storage (reduces iOS Safari eviction risk). */
export function requestPersistentStorage() {
  if (persistRequested) return;
  persistRequested = true;
  navigator.storage?.persist?.().catch(() => {});
}

/** Every stored page thumb of a book in one theme (1.9.1). */
export async function getThumbs(bookId: string, theme: string): Promise<ThumbRecord[]> {
  try {
    return await (await db()).getAllFromIndex('thumbs', 'bookTheme', [bookId, theme]);
  } catch {
    return [];
  }
}

export async function putThumbs(records: ThumbRecord[]) {
  if (!records.length) return;
  try {
    const tx = (await db()).transaction('thumbs', 'readwrite');
    await Promise.all([...records.map((r) => tx.store.put(r)), tx.done]);
  } catch {
    /* storage full or unavailable: thumbs are only a speed-up */
  }
}

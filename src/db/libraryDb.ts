import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BookRecord, ClipRecord, LookupResult, PerchRecord, ReadingProgress } from '../types';

interface OwlDB extends DBSchema {
  books: { key: string; value: BookRecord };
  files: { key: string; value: { bookId: string; data: ArrayBuffer; name: string; type: string } };
  lookupCache: { key: string; value: LookupResult & { key: string; usedAt?: number } };
  clips: { key: string; value: ClipRecord; indexes: { bookId: string } };
  /** 1.9.1: a small stand-in image of every page, per theme, so a fling never shows a blank page. */
  thumbs: { key: string; value: ThumbRecord; indexes: { bookId: string; bookTheme: [string, string] } };
  /** 2.6: Perch's whole-book index, one row per book (docs/Perch.md). */
  perch: { key: string; value: PerchRecord };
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
  // left by older installs (see docs/Perch.md). v5 (1.9.1): page thumbs. v6 (2.6): Perch's index.
  // Books, files, saved lookups, clips and thumbs are never touched (Learnings 11).
  if (dbPromise) return dbPromise;
  const opening = openDB<OwlDB>('owlreader', 6, {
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
      if (oldVersion < 6) d.createObjectStore('perch', { keyPath: 'bookId' });
      // idb's typed schema no longer knows the store, hence the cast
      if ((d.objectStoreNames as DOMStringList).contains('bookIndex'))
        (d as unknown as IDBDatabase).deleteObjectStore('bookIndex');
    },
    // another tab (or a test) holding an older connection mustn't block the upgrade forever
    blocking() {
      dbPromise?.then((d) => d.close());
      dbPromise = null;
    },
    // 2.5.1: iOS can close the connection while Owl is in the background; open a new one next time
    terminated() {
      if (dbPromise === opening) dbPromise = null;
    },
  });
  // a failed open isn't kept: the next call tries again
  opening.catch(() => dbPromise === opening && (dbPromise = null));
  dbPromise = opening;
  return opening;
}

/** 2.5.1: runs `fn` on the database, once more on a fresh connection if the cached one was closed
 * (WebKit closes it without a `close` event, so `terminated` doesn't always fire). */
async function withDb<T>(fn: (d: IDBPDatabase<OwlDB>) => Promise<T>): Promise<T> {
  try {
    return await fn(await db());
  } catch (e) {
    if (!(e instanceof DOMException && e.name === 'InvalidStateError')) throw e;
    dbPromise = null;
    return fn(await db());
  }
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

/** 2.1.2.3: Spread's words for a book live in Cache Storage (not IndexedDB: no schema change). */
export const WORDS_CACHE = 'owl-spread-words-v2'; // 2.1.3.6: v2 adds text sizes and repeated lines
export const wordsKey = (id: string) => `${location.origin}/__owl/words/${encodeURIComponent(id)}`;

export async function deleteBook(bookId: string) {
  const d = await db();
  // one transaction: a book never outlives its file, its clips or its Perch index
  const tx = d.transaction(['books', 'files', 'clips', 'thumbs', 'perch'], 'readwrite');
  const clipKeys = await tx.objectStore('clips').index('bookId').getAllKeys(bookId);
  const thumbKeys = await tx.objectStore('thumbs').index('bookId').getAllKeys(bookId);
  await Promise.all([
    tx.objectStore('books').delete(bookId),
    tx.objectStore('files').delete(bookId),
    ...clipKeys.map((k) => tx.objectStore('clips').delete(k)),
    ...thumbKeys.map((k) => tx.objectStore('thumbs').delete(k)),
    tx.objectStore('perch').delete(bookId),
    tx.done,
  ]);
  // 2.5.1: and its Spread words
  await caches
    ?.open(WORDS_CACHE)
    .then((c) => c.delete(wordsKey(bookId)))
    .catch(() => {});
}

export async function listClips(bookId: string): Promise<ClipRecord[]> {
  const clips = await (await db()).getAllFromIndex('clips', 'bookId', bookId);
  return clips.sort((a, b) => b.createdAt - a.createdAt);
}

export async function putClip(clip: ClipRecord) {
  await withDb((d) => d.put('clips', clip));
}

export async function deleteClip(id: string) {
  await (await db()).delete('clips', id);
}

/** 2.5.1: the whole position, never merged into the old one (a merge kept Spread's `pdfY` and
 * `spot` after Classic moved on, so Classic reopened mid-page). */
export async function updateProgress(bookId: string, progress: ReadingProgress) {
  await withDb(async (d) => {
    const tx = d.transaction('books', 'readwrite');
    const book = await tx.store.get(bookId);
    if (book) await tx.store.put({ ...book, progress });
    await tx.done;
  });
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

/** 2.7 Storage sheet: what Owl keeps on this device, by kind and by book. Sizes are what each
 * part holds (a book's file, its page pictures, its cover and Perch index), read without loading
 * any file or picture; `usage` and `quota` are the browser's own count, when it gives one. */
export interface StorageReport {
  usage?: number;
  quota?: number;
  books: Array<{ id: string; title: string; file: number; pictures: number; extra: number }>;
  /** page pictures, every book and theme: Classic's thumbs and (2.7.2) Spread's gallery pictures */
  pictures: number;
  lookups: { count: number; bytes: number };
}

/** A stored value's rough size: its JSON, two bytes a character as JS strings are kept. */
const jsonBytes = (v: unknown) => {
  try {
    return JSON.stringify(v).length * 2;
  } catch {
    return 0;
  }
};

export async function storageReport(): Promise<StorageReport> {
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  return withDb(async (d) => {
    const books = await d.getAll('books');
    const byBook = new Map(
      books.map((b) => [
        b.id,
        { id: b.id, title: b.title, file: b.fileSize || 0, pictures: 0, extra: (b.coverDataUrl?.length ?? 0) * 2 },
      ]),
    );
    // page pictures: a Blob's size is known without reading it
    let pictures = 0;
    const tx = d.transaction('thumbs');
    for (let c = await tx.store.openCursor(); c; c = await c.continue()) {
      const size = c.value.blob?.size ?? 0;
      pictures += size;
      const b = byBook.get(c.value.bookId);
      if (b) b.pictures += size;
    }
    await tx.done;
    for (const r of await d.getAll('perch')) {
      const b = byBook.get(r.bookId);
      if (b) b.extra += jsonBytes(r);
    }
    const looks = await d.getAll('lookupCache');
    let lookupBytes = looks.reduce((a, l) => a + jsonBytes(l), 0);
    // their photos (Wikimedia, runtime-cached by the service worker): the size each response declares
    if ('caches' in window) {
      for (const name of await caches.keys().catch(() => [] as string[])) {
        if (!name.startsWith('wiki-images')) continue;
        const cache = await caches.open(name);
        for (const req of await cache.keys()) {
          const res = await cache.match(req);
          lookupBytes += Number(res?.headers.get('content-length')) || 0;
        }
      }
    }
    return {
      usage: est?.usage,
      quota: est?.quota,
      books: [...byBook.values()].sort((a, b) => b.file + b.pictures + b.extra - (a.file + a.pictures + a.extra)),
      pictures,
      lookups: { count: looks.length, bytes: lookupBytes },
    };
  });
}

/** Frees the space used by saved Wikipedia lookups and their cached photos. Books are untouched. */
export async function clearLookups() {
  await withDb((d) => d.clear('lookupCache'));
  if ('caches' in window) {
    for (const name of await caches.keys()) if (name.startsWith('wiki-images')) await caches.delete(name);
  }
}

/** 2.7: drops every page picture (Classic draws them again as you read; they're only a speed-up). */
export async function clearPagePictures() {
  await withDb((d) => d.clear('thumbs'));
}

let persistRequested = false;
/** Ask the browser to keep our storage (reduces iOS Safari eviction risk). */
export function requestPersistentStorage() {
  if (persistRequested) return;
  persistRequested = true;
  navigator.storage?.persist?.().catch(() => {});
}

/** 2.7.2: the theme Spread's page pictures (the gallery's and the scrub card's, 264 px) are kept
 * under, beside Classic's 200 px thumbs in the same store: cleared, counted and deleted with them.
 * Ends in `|images7` so `pruneOldThumbs` leaves them be. */
export const wallTheme = (theme: string) => `wall|${theme}|images7`;

/** Every stored page thumb of a book in one theme (1.9.1). */
export async function getThumbs(bookId: string, theme: string): Promise<ThumbRecord[]> {
  try {
    return await (await db()).getAllFromIndex('thumbs', 'bookTheme', [bookId, theme]);
  } catch {
    return [];
  }
}

/** 2.5.1: deletes thumbs no reader reads any more (stored before 2.2.9.1 under a theme without
 * `|images7`, see `storedTheme` in PdfReader). Once per install, in the background. */
export async function pruneOldThumbs() {
  const done = 'owl.thumbs.pruned.v1';
  if (localStorage.getItem(done)) return;
  try {
    const tx = (await db()).transaction('thumbs', 'readwrite');
    // keys only ([bookId, theme]): no thumb is read
    for (let c = await tx.store.index('bookTheme').openKeyCursor(); c; c = await c.continue()) {
      const theme = c.key[1];
      if (theme !== 'light' && !theme.endsWith('|images7')) await tx.store.delete(c.primaryKey);
    }
    await tx.done;
    localStorage.setItem(done, '1');
  } catch {
    /* try again next launch */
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

/** 2.6 Perch: a book's index (loaded only once the Owl button is tapped). */
export async function getPerch(bookId: string): Promise<PerchRecord | undefined> {
  return withDb((d) => d.get('perch', bookId));
}

export async function putPerch(record: PerchRecord) {
  await withDb((d) => d.put('perch', record));
}

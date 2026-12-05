import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  currentPage,
  goToPage,
  importChronicle,
  mockWikipedia,
  openChronicle,
  selectWord,
  showReaderBars,
  tapPill,
} from './helpers';

/** 2.6 Perch (docs/Perch.md): the Owl button lists who and what is on the page; "In this book". */

const LANTERN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'lantern.epub');

test.beforeEach(async ({ page }) => {
  await mockWikipedia(page);
});

const perchLoaded = (page: Page) =>
  page.evaluate(() => performance.getEntriesByType('resource').some((e) => /perchWorker|compromise|PerchList/.test(e.name)));

/** The stored Perch row for the only book (null when none). */
const perchRow = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ indexedPages: number; totalPages: number } | null>((res, rej) => {
        const r = indexedDB.open('owlreader');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const q = r.result.transaction('perch').objectStore('perch').getAll();
          q.onsuccess = () => {
            r.result.close();
            res(q.result[0] ?? null);
          };
        };
      }),
  );

async function openPerch(page: Page) {
  await showReaderBars(page);
  await page.getByRole('button', { name: 'Who and what is on this page' }).click();
  const drawer = page.getByRole('dialog', { name: 'Lookup' });
  await expect(drawer.locator('section[data-kind]').first()).toBeVisible();
  return drawer;
}

test(
  'the Owl button lists the chapter names in sections; a tap looks one up and Back returns',
  { tag: '@smoke' },
  async ({ page }) => {
    await importChronicle(page);
    await openChronicle(page);
    await page.waitForTimeout(500);
    expect(await perchLoaded(page)).toBe(false); // nothing of Perch loads before the first tap
    const drawer = await openPerch(page);
    await expect(drawer).toContainText('In this chapter');
    await expect(drawer.getByRole('region', { name: 'People' }).getByRole('button', { name: /^Jensen Huang, / })).toBeVisible();
    await expect(drawer.getByRole('region', { name: 'Places' }).getByRole('button', { name: /^Santa Clara, / })).toBeVisible();
    await expect(drawer.getByRole('button', { name: /^Nvidia, / })).toBeVisible();
    await expect(drawer.getByRole('button', { name: /^Chapter/ })).toHaveCount(0);
    await drawer.getByRole('button', { name: /^Santa Clara, / }).click();
    await expect(drawer).toContainText('Santa Clara is a city in California');
    await expect(drawer.getByRole('link', { name: /Search “Santa Clara” on Google/ })).toBeVisible();
    await drawer.getByRole('button', { name: 'Back to results' }).click();
    await expect(drawer.getByRole('region', { name: 'People' })).toBeVisible();
    await expect(drawer.getByRole('searchbox', { name: 'Search Wikipedia' })).toHaveValue('');
  },
);

test('In this book: the whole book is read after the first tap, and a page pill jumps there and back', async ({ page }) => {
  await importChronicle(page);
  await openChronicle(page);
  await goToPage(page, 4);
  const drawer = await openPerch(page);
  await expect.poll(async () => (await perchRow(page))?.indexedPages ?? 0, { timeout: 30_000 }).toBe(12);
  await drawer.getByRole('button', { name: 'Close lookup' }).click();
  await expect(drawer).toBeHidden();

  await selectWord(page, 'Bumpgate', 4);
  await tapPill(page, 'Bumpgate');
  const line = drawer.getByRole('button', { name: /^p\. 3 · 4 pages$/ });
  await expect(line).toBeVisible();
  await line.click();
  await expect(drawer).toContainText('later dubbed Bumpgate');
  await drawer.getByRole('button', { name: 'Go to page 7' }).click();
  await expect(drawer).toBeHidden();
  await expect.poll(() => currentPage(page)).toBe(7);
  await page.getByRole('button', { name: 'Back to page 4' }).click();
  await expect.poll(() => currentPage(page)).toBe(4);
});

test('deleting a book deletes its Perch row', async ({ page }) => {
  await importChronicle(page);
  await openChronicle(page);
  await openPerch(page);
  await expect.poll(async () => (await perchRow(page))?.indexedPages ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await showReaderBars(page);
  await page.getByRole('button', { name: 'Back to Library' }).click();
  await page.getByRole('button', { name: 'Options for The Chip Chronicle' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('The Chip Chronicle')).toHaveCount(0);
  expect(await perchRow(page)).toBeNull();
});

test('IDB v6 adds the perch store and keeps every book, file and clip of a v5 install', async ({ page }) => {
  await importChronicle(page);
  // roll the database back to v5 (no perch store) with the same rows, as an install of 2.5.5 has it
  await page.evaluate(async () => {
    const all = (db: IDBDatabase, s: string) =>
      new Promise<unknown[]>((res) => {
        const q = db.transaction(s).objectStore(s).getAll();
        q.onsuccess = () => res(q.result);
      });
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open('owlreader');
      r.onsuccess = () => res(r.result);
    });
    const rows = { books: await all(db, 'books'), files: await all(db, 'files') };
    db.close();
    await new Promise((res) => {
      const d = indexedDB.deleteDatabase('owlreader');
      d.onsuccess = d.onerror = d.onblocked = res;
    });
    await new Promise<void>((res) => {
      const r = indexedDB.open('owlreader', 5);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('books', { keyPath: 'id' });
        d.createObjectStore('files', { keyPath: 'bookId' });
        d.createObjectStore('lookupCache', { keyPath: 'key' });
        d.createObjectStore('clips', { keyPath: 'id' }).createIndex('bookId', 'bookId');
        const t = d.createObjectStore('thumbs', { keyPath: 'key' });
        t.createIndex('bookId', 'bookId');
        t.createIndex('bookTheme', ['bookId', 'theme']);
      };
      r.onsuccess = () => {
        const tx = r.result.transaction(['books', 'files', 'clips'], 'readwrite');
        for (const b of rows.books) tx.objectStore('books').put(b);
        for (const f of rows.files) tx.objectStore('files').put(f);
        const book = rows.books[0] as { id: string };
        tx.objectStore('clips').put({
          id: 'c1',
          bookId: book.id,
          startPage: 1,
          startY: 0,
          endPage: 1,
          endY: 0.2,
          title: 'Kept',
          previewText: '',
          createdAt: 1,
        });
        tx.oncomplete = () => {
          r.result.close();
          res();
        };
      };
    });
  });
  await page.reload();
  await openChronicle(page);
  const stores = await page.evaluate(
    () =>
      new Promise<{ version: number; names: string[]; clips: number }>((res) => {
        const r = indexedDB.open('owlreader');
        r.onsuccess = () => {
          const q = r.result.transaction('clips').objectStore('clips').count();
          q.onsuccess = () => {
            res({ version: r.result.version, names: [...r.result.objectStoreNames], clips: q.result });
            r.result.close();
          };
        };
      }),
  );
  expect(stores.version).toBe(6);
  expect(stores.names.sort()).toEqual(['books', 'clips', 'files', 'lookupCache', 'perch', 'thumbs']);
  expect(stores.clips).toBe(1);
  await openPerch(page);
});

test('Perch reads an EPUB in Spread the same way', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(LANTERN);
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await page.waitForFunction(() => document.querySelector('.sp-flow') && !document.querySelector('.sp-view[data-busy]'));
  // past the cover, onto prose
  for (let i = 0; i < 3; i++) {
    await page.mouse.click(370, 420);
    await page.waitForTimeout(450);
  }
  await page.mouse.click(195, 420);
  await page.locator('[data-part="Owl button"]').click();
  const list = page.getByRole('dialog', { name: 'Lookup' });
  await expect(
    list.getByRole('button', { name: /^(Ada Lovelace|Charles Babbage|Mary Somerville|London|Cambridge), / }).first(),
  ).toBeVisible();
  await expect.poll(async () => (await perchRow(page))?.indexedPages ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
});

test('indexing a 300-page book leaves the main thread free while reading (4× CPU throttle)', async ({ page }) => {
  const { importAtlas, openAtlas } = await import('./helpers');
  await importAtlas(page);
  await openAtlas(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => {
    (window as unknown as { __long: number[] }).__long = [];
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) (window as unknown as { __long: number[] }).__long.push(e.duration);
    }).observe({ type: 'longtask' });
  });
  const drawer = await openPerch(page);
  await drawer.getByRole('button', { name: 'Close lookup' }).click();
  await expect(drawer).toBeHidden();
  await page.waitForTimeout(1500);
  const before = await page.evaluate(() => (window as unknown as { __long: number[] }).__long.length);
  // read on while it indexes: flings down the book
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 1600);
    await page.waitForTimeout(700);
  }
  const long = await page.evaluate((n) => (window as unknown as { __long: number[] }).__long.slice(n), before);
  expect(long.filter((d) => d > 120)).toEqual([]);
  // it waits out the reading (Classic's idle slot), then carries on once the page is still
  await expect.poll(async () => (await perchRow(page))?.indexedPages ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
});

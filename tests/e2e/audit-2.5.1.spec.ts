import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentPage, goToPage, importAtlas, openAtlas, showReaderBars } from './helpers';

/** 2.5.1: fixes from the 2.5 audit (H2, H3, the EPUB sanitising check, M3, M13; in git history). */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** Runs `fn` on Owl's database in the page: (db, done) => call done(result). */
const withDb = <T>(page: Page, fn: string) =>
  page.evaluate(
    (src) =>
      new Promise<T>((resolve, reject) => {
        const r = indexedDB.open('owlreader');
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const db = r.result;
          new Function('db', 'done', src)(db, (v: T) => {
            db.close();
            resolve(v);
          });
        };
      }),
    fn,
  );
const books = (page: Page) =>
  withDb<Array<{ id: string; title: string; progress: Record<string, unknown> }>>(
    page,
    `const q = db.transaction('books').objectStore('books').getAll(); q.onsuccess = () => done(q.result);`,
  );
const setProgress = (page: Page, progress: object) =>
  withDb<void>(
    page,
    `const s = db.transaction('books', 'readwrite').objectStore('books');
     const q = s.getAll();
     q.onsuccess = () => { const b = q.result[0]; b.progress = ${JSON.stringify(progress)}; s.put(b).onsuccess = () => done(); };`,
  );

/** How far down the screen's top is into page `n` of Classic, in pages (0 = its top edge). */
const intoPage = (page: Page, n: number) =>
  page.evaluate((n) => {
    const box = document.querySelector('.pdf-scroller')!.getBoundingClientRect();
    const p = document.querySelector(`.pdf-page[data-page="${n}"]`)!.getBoundingClientRect();
    return (box.top - p.top) / p.height;
  }, n);

test('H2: after Spread left a spot mid-page, Classic reopens at the top of the page it moved to', async ({ page }) => {
  await importAtlas(page);
  // what a Spread session on page 10 leaves behind: 70% down, with its exact spot
  await setProgress(page, { percentage: 3.3, pdfPage: 10, pdfY: 0.7, spot: { page: 10, b: 3, c: 12, y: 0.7 } });
  await page.reload();
  await openAtlas(page);
  await expect.poll(() => currentPage(page)).toBe(10);
  await goToPage(page, 40);
  await page.waitForTimeout(800); // past the save debounce
  // the whole position, nothing of Spread's kept
  const saved = (await books(page))[0].progress;
  expect(saved).toEqual({ pdfPage: 40, pdfY: 0, percentage: expect.any(Number) });

  await showReaderBars(page);
  await page.getByRole('button', { name: 'Back to Library' }).click();
  await openAtlas(page);
  await expect.poll(() => currentPage(page)).toBe(40);
  await expect.poll(() => intoPage(page, 40)).toBeLessThan(0.05);
});

async function openEpub(page: Page, file: string, title: string) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'black', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, file));
  await expect(page.getByText(title).first()).toBeVisible();
  await reopenEpub(page);
}
async function reopenEpub(page: Page) {
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await settled(page);
}
const settled = (page: Page) =>
  page.waitForFunction(() => document.querySelector('.sp-flow') && !document.querySelector('.sp-view[data-busy]'));
const label = (page: Page) => page.locator('[data-part="Scrubber"]').getAttribute('aria-valuetext');

test('EPUB sanitising: no script, handler, frame or remote fetch from a hostile book runs', async ({ page }) => {
  const remote: string[] = [];
  const dialogs: string[] = [];
  page.on('request', (r) => /evil\.example/.test(r.url()) && remote.push(r.url()));
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  await openEpub(page, 'hostile.epub', 'The Hostile Book');
  // the words are there, as words
  await expect(page.locator('.sp-view')).toContainText('The first paragraph is safe to read');
  await expect(page.locator('.sp-view')).toContainText('A paragraph with handlers on it, read as plain words.');
  // read to the end, tapping on every page (a handler that survived would fire)
  for (let i = 0; i < 4; i++) {
    await page.mouse.click(370, 420);
    await page.waitForTimeout(450);
  }
  await page.mouse.move(195, 420);
  const dom = await page.evaluate(() => {
    const root = document.querySelector('.sp-view')!;
    const all = [...root.querySelectorAll('*')];
    return {
      active: root.querySelectorAll('script, iframe, object, embed, link, style, svg script, frame').length,
      handlers: all.filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).map((e) => e.outerHTML.slice(0, 80)),
      jsUrls: all.filter((e) => [...e.attributes].some((a) => /^\s*javascript:/i.test(a.value))).length,
      remote: all.filter((e) => [...e.attributes].some((a) => /evil\.example/.test(a.value))).length,
      pwned: (window as unknown as { __pwned?: number }).__pwned ?? 0,
    };
  });
  expect(dom).toEqual({ active: 0, handlers: [], jsUrls: 0, remote: 0, pwned: 0 });
  expect(remote).toEqual([]);
  expect(dialogs).toEqual([]);
});

test('H3: a chapter’s own <style> stays in that chapter', async ({ page }) => {
  await openEpub(page, 'hostile.epub', 'The Hostile Book');
  const flow = page.locator('.sp-flow');
  // .big { font-size: 2em } makes a short line a heading in chapter one only
  await expect(flow.locator('.sp-h', { hasText: 'Only big in chapter one' })).toHaveCount(1);
  await expect(flow.locator('p', { hasText: 'Not big in chapter two' })).toHaveCount(1);
  await expect(flow.locator('.sp-h', { hasText: 'Not big in chapter two' })).toHaveCount(0);
});

test('H3: an EPUB saved in another page cut reopens at its chapter’s start', async ({ page }) => {
  await openEpub(page, 'lantern.epub', 'The Lantern Engine');
  // the contents: go into chapter two, then a few pages on
  await page.locator('[data-part="Chapter title"]').click();
  await page.getByText('Chapter Two: The Engine').click();
  await expect(page.locator('h2.sp-h', { hasText: 'Chapter Two' })).toBeInViewport();
  const chapter = Number(/Page (\d+)/.exec((await label(page)) ?? '')?.[1]);
  for (let i = 0; i < 3; i++) {
    await page.mouse.click(370, 420);
    await page.waitForTimeout(450);
  }
  await page.waitForTimeout(800);
  const saved = (await books(page))[0].progress;
  expect(saved.flow).toMatch(/^[0-9a-f]{8}$/);
  expect(saved.pdfPage).toBeGreaterThan(chapter);

  // same cut: back where it was (a reload reopens the book that was open)
  await page.reload();
  await settled(page);
  await expect.poll(async () => Number(/Page (\d+)/.exec((await label(page)) ?? '')?.[1])).toBeGreaterThan(chapter);

  // another cut (as if a newer Owl paged the book differently): the chapter's start
  await setProgress(page, { ...saved, flow: '00000000' });
  await page.reload();
  await settled(page);
  await expect(page.locator('h2.sp-h', { hasText: 'Chapter Two' })).toBeInViewport();
});

test('M3 and M13: deleting a book drops its Spread words; old-theme thumbs are pruned once', async ({ page }) => {
  await importAtlas(page);
  const id = (await books(page))[0].id;
  await page.evaluate(async (id) => {
    const c = await caches.open('owl-spread-words-v2');
    await c.put(`${location.origin}/__owl/words/${encodeURIComponent(id)}`, new Response('{}'));
  }, id);
  // thumbs as 2.2.9 left them (no |images7) beside today's
  await withDb<void>(
    page,
    `const s = db.transaction('thumbs', 'readwrite').objectStore('thumbs');
     const put = (theme, page) => s.put({ key: '${id}|' + theme + '|' + page, bookId: '${id}', theme, page, blob: new Blob(['x']) });
     put('black', 1); put('sepia', 1); put('black|images7', 1); put('light', 1); put('wall|light|images7', 1);
     s.transaction.oncomplete = () => done();`,
  );
  await page.evaluate(() => localStorage.removeItem('owl.thumbs.pruned.v1'));
  await page.reload();
  const themes = () =>
    withDb<string[]>(
      page,
      `const q = db.transaction('thumbs').objectStore('thumbs').getAll(); q.onsuccess = () => done(q.result.map((t) => t.theme).sort());`,
    );
  // 2.7.2: Spread's gallery pictures (`wallTheme`) are today's too
  await expect.poll(themes, { timeout: 15_000 }).toEqual(['black|images7', 'light', 'wall|light|images7']);

  // delete the book: its words go too
  await page.getByRole('button', { name: 'Options for Sample Atlas' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('button', { name: 'Open Sample Atlas' })).toHaveCount(0);
  const words = await page.evaluate(async (id) => {
    const c = await caches.open('owl-spread-words-v2');
    return !!(await c.match(`${location.origin}/__owl/words/${encodeURIComponent(id)}`));
  }, id);
  expect(words).toBe(false);
});

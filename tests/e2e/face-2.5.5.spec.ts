import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2.5.5: Spread's typeface (Settings > Font, Serif or Sans). A new face is a new input to Spread's
 * layout (audit M5), so this is a small layout matrix: fixtures × text sizes × faces read the same
 * words in the same order, and a switch keeps the place being read (PDF and EPUB).
 */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

const settled = (page: Page) =>
  page.waitForFunction(() => document.querySelector('.sp-flow') && !document.querySelector('.sp-view[data-busy]'));

async function open(page: Page, file: string, prefs: object) {
  await page.addInitScript((p) => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2, ...p }));
  }, prefs);
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, file));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await settled(page);
}
async function reopen(page: Page) {
  await page.reload();
  // Owl may reopen the book by itself; if it shows the library, open it
  const btn = page.getByRole('button', { name: /^Open / }).first();
  await expect(btn.or(page.locator('.sp-flow > *').first())).toBeAttached();
  if (await btn.isVisible()) await btn.click();
  await settled(page);
}

/** The words on the screen, in reading order (inside the kept pages of their section). */
const screenWords = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll(
      '.sp-track .sp-flow p, .sp-track .sp-flow h2, .sp-track .sp-flow h3, .sp-track .sp-flow h4',
    )) {
      const sec = el.closest('.sp-sec')!.getBoundingClientRect();
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
        const re = /\S+/g;
        let m;
        while ((m = re.exec(t.data))) {
          const rg = document.createRange();
          rg.setStart(t, m.index);
          rg.setEnd(t, m.index + 1);
          const r = rg.getClientRects()[0];
          if (r && r.left >= 0 && r.right <= innerWidth && r.left >= sec.left && r.right <= sec.right + 1)
            out.push(m[0].replace(/­/g, ''));
        }
      }
    }
    return out;
  });
const turn = async (page: Page) => {
  await page.mouse.click(370, 420);
  await page.waitForTimeout(450);
};
/** The words of `screens` screens from where the book is, one after another. */
async function read(page: Page, screens: number) {
  const all: string[] = [];
  for (let i = 0; i < screens; i++) {
    all.push(...(await screenWords(page)));
    await turn(page);
  }
  return all;
}

async function settings(page: Page) {
  // the middle shows the reader bars (and hides them when they're up)
  if (!(await page.locator('header[aria-hidden="false"]').count())) await page.mouse.click(195, 420);
  await page.getByRole('button', { name: 'Reading settings' }).click();
  const panel = page.getByRole('dialog', { name: 'Reading settings' });
  await expect(panel).toBeVisible();
  return panel;
}
async function pickFace(page: Page, name: 'Serif' | 'Sans') {
  const panel = await settings(page);
  await panel.getByRole('radio', { name }).click();
  await settled(page);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
}
const face = (page: Page) => page.locator('.sp-view').getAttribute('data-face');
const contains = (hay: string[], needle: string[]) => hay.join(' ').includes(needle.join(' '));

/** Owl's saved progress for the one book. */
const progress = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, unknown>>((resolve) => {
        const r = indexedDB.open('owlreader');
        r.onsuccess = () => {
          const q = r.result.transaction('books').objectStore('books').getAll();
          q.onsuccess = () => {
            r.result.close();
            resolve(q.result[0].progress);
          };
        };
      }),
  );

test.describe.configure({ timeout: 90_000 });

test('a font switch keeps the place, there and back and after reopening (PDF)', async ({ page }) => {
  await open(page, 'novel.pdf', {});
  for (let i = 0; i < 6; i++) await turn(page);
  const spot = (await screenWords(page)).slice(0, 4);
  expect(spot).toHaveLength(4);

  await pickFace(page, 'Sans');
  expect(await face(page)).toBe('sans');
  expect(
    await page
      .locator('.sp-flow')
      .first()
      .evaluate((el) => getComputedStyle(el).fontFamily),
  ).toContain('system-ui');
  expect(contains(await screenWords(page), spot), 'the same words on screen in Sans').toBe(true);

  await pickFace(page, 'Serif');
  expect((await screenWords(page)).slice(0, 4), 'back to Serif: the same first words').toEqual(spot);

  await pickFace(page, 'Sans');
  await page.waitForTimeout(1500); // the spot is saved a moment after the last change
  await reopen(page);
  expect(await face(page), 'the choice is kept').toBe('sans');
  expect(contains(await screenWords(page), spot), 'reopened in Sans at the same words').toBe(true);
});

test('a font switch keeps an EPUB on its page, with the same page cut', async ({ page }) => {
  await open(page, 'lantern.epub', {});
  for (let i = 0; i < 5; i++) await turn(page);
  await page.waitForTimeout(800);
  const before = await progress(page);
  const spot = (await screenWords(page)).slice(0, 4);
  expect(spot).toHaveLength(4);

  await pickFace(page, 'Sans');
  expect(contains(await screenWords(page), spot)).toBe(true);
  await page.waitForTimeout(1500);
  const after = await progress(page);
  // pages are cut by characters, not by the face: same page, same fingerprint, so no chapter-start fallback
  expect(after.flow).toBe(before.flow);
  expect(after.pdfPage).toBe(before.pdfPage);

  await reopen(page);
  expect(contains(await screenWords(page), spot), 'reopened at the same words').toBe(true);
});

// the layout matrix: the same words, in order, whatever the face and size
for (const file of ['novel.pdf', 'lantern.epub']) {
  for (const textSize of [0, 2, 8]) {
    test(`${file} at size ${textSize} reads the same words in Serif and Sans`, async ({ page }) => {
      await open(page, file, { textSize });
      const serif = await read(page, 10);
      // back to the start in Sans
      await page.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('owl.settings.v1')!);
        localStorage.setItem('owl.settings.v1', JSON.stringify({ ...s, typeface: 'sans' }));
      });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            const r = indexedDB.open('owlreader');
            r.onsuccess = () => {
              const s = r.result.transaction('books', 'readwrite').objectStore('books');
              const q = s.getAll();
              q.onsuccess = () => {
                const b = q.result[0];
                b.progress = { pdfPage: 1, pdfY: 0, percentage: 0, ...(b.progress.flow && { flow: b.progress.flow }) };
                s.put(b).onsuccess = () => {
                  r.result.close();
                  resolve();
                };
              };
            };
          }),
      );
      await reopen(page);
      expect(await face(page)).toBe('sans');
      const sans = await read(page, 10);
      expect(serif.length).toBeGreaterThan(200);
      expect(sans.length).toBeGreaterThan(200);
      const n = Math.min(serif.length, sans.length);
      // nothing lost, doubled or reordered at a page edge
      expect(sans.slice(0, n).join(' ')).toBe(serif.slice(0, n).join(' '));
    });
  }
}

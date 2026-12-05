import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.5.3: a PDF in Spread always reopens on the page it was left on, whatever the saved spot says. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

const settled = (page: Page) =>
  page.waitForFunction(() => document.querySelector('.sp-flow > *') && !document.querySelector('.sp-view[data-busy]'));

/** The PDF pages whose words are on screen. */
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const out = new Set<number>();
    for (const el of document.querySelectorAll<HTMLElement>('.sp-flow [data-p]'))
      for (const r of el.getClientRects()) if (r.width > 0 && r.left >= 0 && r.right <= innerWidth) out.add(+el.dataset.p!);
    return [...out];
  });

const setProgress = (page: Page, progress: object) =>
  page.evaluate(
    (progress) =>
      new Promise<void>((res) => {
        const r = indexedDB.open('owlreader');
        r.onsuccess = () => {
          const s = r.result.transaction('books', 'readwrite').objectStore('books');
          const q = s.getAll();
          q.onsuccess = () => {
            const b = q.result[0];
            b.progress = progress;
            s.put(b).onsuccess = () => {
              r.result.close();
              res();
            };
          };
        };
      }),
    progress,
  );

for (const [file, pages] of [
  ['novel.pdf', [3, 5, 9, 14]],
  ['atlas.pdf', [8, 41, 120]],
] as const)
  test(`${file}: a saved spot that can't be found still reopens on its page`, async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem('owl.settings.v1'))
        localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
    });
    await page.goto('/');
    await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, file));
    const open = page.getByRole('button', { name: /^Open / }).first();
    await expect(open).toBeVisible();
    for (const p of pages)
      for (const spot of [
        { page: p, b: 999, c: 0, y: 0.5 }, // past the page's last block
        { page: p, b: 0, c: 99999, y: 0.5 }, // past the block's last letter
      ]) {
        await page.goto('/');
        await setProgress(page, { percentage: 1, pdfPage: p, pdfY: 0.5, spot });
        await page.reload();
        await page
          .getByRole('button', { name: /^Open / })
          .first()
          .click();
        await settled(page);
        expect(await onScreen(page), `${file} page ${p} ${JSON.stringify(spot)}`).toContain(p);
      }
  });

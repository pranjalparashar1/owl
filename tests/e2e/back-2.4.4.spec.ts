import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.4.4: reading back from where Spread opened (a reopen, a jump) never meets a short page. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** The page on show: how far down its last line ends (share of the page), and whether it opens a chapter. */
const shown = (page: Page) =>
  page.evaluate(() => {
    let low = 0;
    let colH = 0;
    let top = 0;
    let opens = false;
    let first = '';
    for (const flow of document.querySelectorAll<HTMLElement>('.sp-flow')) {
      const f = flow.getBoundingClientRect();
      for (const el of flow.children) {
        for (const r of el.getClientRects()) {
          if (r.width === 0 || r.left < 0 || r.right > innerWidth) continue;
          if (el.classList.contains('sp-open')) opens = true;
          if (!first) first = (el.textContent ?? '').slice(0, 40);
          colH = f.height;
          top = f.top;
          low = Math.max(low, r.bottom);
        }
      }
    }
    return { fill: colH ? (low - top) / colH : 0, opens, first };
  });
const screen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread.screen.current);
const turn = async (page: Page, dir: 1 | -1, wait = 700) => {
  await page.mouse.click(dir > 0 ? 360 : 30, 420);
  await page.waitForTimeout(wait);
};

test('2.4.4: reading back from where Spread reopened, every page but a chapter’s last is full', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, 'novel.pdf'));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
  await page.mouse.click(195, 420); // the bars away
  await page.waitForTimeout(500);
  // read on into the second run of PDF pages (7–12), then open the book again there: Spread lays it
  // out from that PDF page, and the run before it is built backward
  for (let i = 0; i < 20; i++) await turn(page, 1, 120);
  await page.waitForTimeout(1500);
  await page.reload(); // Owl reopens the book it was in
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
  await page.waitForTimeout(800);
  await page.mouse.click(195, 420);
  await page.waitForTimeout(500);
  const pages: Array<{ fill: number; opens: boolean; first: string }> = [];
  const back = (await screen(page)) + 3; // past the first page laid out on reopening (screen 0)
  for (let i = 0; i < back; i++) {
    await turn(page, -1);
    pages.unshift(await shown(page));
  }
  // a short page is a chapter's last: the page after it opens the next chapter
  for (let k = 0; k < pages.length - 1; k++) if (pages[k].fill < 0.85) expect(pages[k + 1].opens, `page ${k}`).toBe(true);
  // no page twice (the run built backward overlaps the one after it until it's laid out again)
  for (let k = 0; k < pages.length - 1; k++) expect(pages[k].first, `page ${k}`).not.toBe(pages[k + 1].first);
  // and on again, past where it opened
  const fwd: Array<{ fill: number; opens: boolean; first: string }> = [await shown(page)];
  for (let i = 0; i < 5; i++) {
    await turn(page, 1);
    fwd.push(await shown(page));
  }
  for (let k = 0; k < fwd.length - 1; k++) expect(fwd[k].first, `on, page ${k}`).not.toBe(fwd[k + 1].first);
  for (let k = 0; k < fwd.length - 1; k++) if (fwd[k].fill < 0.85) expect(fwd[k + 1].opens, `on, page ${k}`).toBe(true);
});

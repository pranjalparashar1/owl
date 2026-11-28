import { expect, test } from '@playwright/test';
import { ATLAS_PAGES, importAtlas, openAtlas } from './helpers';

/**
 * 1.9.1: every page has a thumb (a tiny JPEG, kept in IndexedDB per book and theme), drawn by a
 * ghost column under the real pages, so fast flings one after another never show a blank page.
 * 1.9.0 painted previews only for ~55 pages around the reader: the second fast fling in a row
 * was 64% blank, the third 97%.
 */

/** Share of points down the middle of the screen where a page shows nothing. */
const blankShare = () => {
  const sr = document.querySelector('.pdf-scroller')!.getBoundingClientRect();
  let blank = 0;
  let n = 0;
  for (let y = sr.top + 5; y < sr.bottom; y += 20) {
    n++;
    const els = document.elementsFromPoint(sr.left + sr.width / 2, y) as HTMLElement[];
    const shows = els.some(
      (el) =>
        el.classList.contains('pdf-canvas') ||
        el.classList.contains('pdf-detail') ||
        ((el.classList.contains('pdf-page') || el.classList.contains('pdf-ghost')) && el.style.backgroundImage.includes('url')),
    );
    const onPage = els.some((el) => el.classList.contains('pdf-page') || el.classList.contains('pdf-ghost'));
    if (onPage && !shows) blank++;
  }
  return blank / n;
};

/** An iOS-like fling from `v0` px/s; resolves with the worst blank share of any frame. */
const fling = (v0: number) =>
  new Promise<number>((resolve) => {
    const sc = document.querySelector<HTMLElement>('.pdf-scroller')!;
    const share = (window as unknown as { __blank: () => number }).__blank;
    let v = v0;
    let last = performance.now();
    let worst = 0;
    let frames = 0;
    const step = (t: number) => {
      const dt = (t - last) / 1000;
      last = t;
      sc.scrollTop += v * dt;
      v *= Math.pow(0.2, dt);
      if (++frames > 2) worst = Math.max(worst, share());
      if (v > 60) requestAnimationFrame(step);
      else resolve(worst);
    };
    requestAnimationFrame(step);
  });

const thumbed = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.querySelectorAll('.pdf-ghost[style*="blob:"]').length);

test('fast flings in a row never show a blank page, and thumbs come back instantly on reopen', async ({ page }) => {
  test.setTimeout(90_000);
  await importAtlas(page);
  await openAtlas(page);
  // the whole book gets thumbs in idle time
  await expect.poll(() => thumbed(page), { timeout: 40_000 }).toBe(ATLAS_PAGES);
  await page.evaluate(`window.__blank = ${blankShare.toString()}`);
  for (let i = 0; i < 3; i++) {
    expect(await page.evaluate(fling, 25_000)).toBeLessThan(0.05);
    await page.waitForTimeout(500);
  }
  // reopening reads them from IndexedDB: no redraw needed
  await page.waitForTimeout(1500); // the last batch reaches IndexedDB
  await page.reload(); // reopens the book it was reading
  await expect.poll(() => thumbed(page), { timeout: 3_000 }).toBe(ATLAS_PAGES);
});

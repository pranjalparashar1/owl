import { expect, test, type Page } from '@playwright/test';
import { currentPage, goToPage, importAtlas, openAtlas } from './helpers';

/**
 * 2.0.3.3: rotating the phone kept the reader scrolling on its own and landed far from the page
 * being read. Rotation re-lays the column out and Owl puts the reading spot back with one big
 * scrollTop jump; within 3 s of a finger lift the fling cap (1.9.2) took that jump for a fast
 * fling and glided on from it, and the glide's positions then became the new reading spot.
 */

/** A finger lifted off the page (a tap), as just before turning the phone. */
async function tap(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 400 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const scrollTop = (page: Page) => page.evaluate(() => document.querySelector('.pdf-scroller')!.scrollTop);

/** scrollTop stays put for `ms` (no glide, no drift). */
async function expectStill(page: Page, ms = 1200) {
  await page.waitForTimeout(300);
  const a = await scrollTop(page);
  await page.waitForTimeout(ms);
  expect(Math.abs((await scrollTop(page)) - a)).toBeLessThan(2);
}

test('rotating to landscape and back keeps the page and does not scroll on its own', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await goToPage(page, 120);
  await expect.poll(() => currentPage(page)).toBe(120);
  await page.waitForTimeout(500);

  for (const size of [
    { width: 844, height: 390 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ]) {
    await tap(page);
    await page.setViewportSize(size);
    await expectStill(page);
    expect(Math.abs((await currentPage(page)) - 120)).toBeLessThanOrEqual(1);
  }
});

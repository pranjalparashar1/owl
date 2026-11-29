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

/**
 * Where the reader's spot is on screen: the page under the middle of the screen and how far its
 * top is from the top of the screen. A late restore (real page sizes landing a beat after a
 * rotation, when the machine is busy) moves scrollTop by the same amount the column above grew, so
 * the text stays put; scrollTop alone can't tell that from drift (2.0.3.6: flaky under load).
 */
const spot = (page: Page) =>
  page.evaluate(() => {
    const y = innerHeight / 2;
    const p = [...document.querySelectorAll<HTMLElement>('.pdf-page')].find((el) => {
      const r = el.getBoundingClientRect();
      return r.top <= y && r.bottom > y;
    });
    return p ? { page: p.dataset.page, top: p.getBoundingClientRect().top } : null;
  });

/** What's on screen stays put for `ms` (no glide, no drift). */
async function expectStill(page: Page, ms = 1200) {
  await page.waitForTimeout(300);
  const a = await spot(page);
  await page.waitForTimeout(ms);
  const b = await spot(page);
  expect(b?.page).toBe(a?.page);
  expect(Math.abs((b?.top ?? 0) - (a?.top ?? 1e9))).toBeLessThan(2);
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

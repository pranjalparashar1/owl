import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { importChronicle, openChronicle } from './helpers';

/**
 * 1.8.6: pinching out from a zoomed-in page shows the page around the fingers, not the old screen
 * shrunk into a box with black around it (1.8.4–1.8.5 scaled the scroll box itself, so its clip
 * shrank with it and nothing outside the old screen could appear).
 */

type Pt = { x: number; y: number; id: number };
const pts = (cx: number, cy: number, d: number): Pt[] => [
  { x: cx - d / 2, y: cy, id: 0 },
  { x: cx + d / 2, y: cy, id: 1 },
];

/** Two fingers from `d0` to `d1` px apart around the screen centre; lifts only if `lift`. */
async function pinch(cdp: CDPSession, page: Page, d0: number, d1: number, lift = true, steps = 24) {
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(w / 2, h / 2, d0) });
  for (let i = 1; i <= steps; i++) {
    const d = d0 + ((d1 - d0) * i) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(w / 2, h / 2, d) });
    await page.waitForTimeout(8);
  }
  if (lift) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** Fraction of the screen showing pages: page boxes as drawn (transforms included), clipped by the scroll box. */
const pageCover = (page: Page) =>
  page.evaluate(() => {
    const clip = document.querySelector('.pdf-scroller')!.getBoundingClientRect();
    const x0 = Math.max(0, clip.left);
    const x1 = Math.min(innerWidth, clip.right);
    const y0 = Math.max(0, clip.top);
    const y1 = Math.min(innerHeight, clip.bottom);
    let area = 0;
    for (const el of document.querySelectorAll('.pdf-page, .pdf-spacer')) {
      const r = el.getBoundingClientRect();
      const w = Math.min(x1, r.right) - Math.max(x0, r.left);
      const h = Math.min(y1, r.bottom) - Math.max(y0, r.top);
      if (w > 0 && h > 0) area += w * h;
    }
    return area / (innerWidth * innerHeight);
  });

test('pinching out from a zoom shows the pages around, then settles at the default', async ({ page }) => {
  await importChronicle(page);
  await openChronicle(page);
  await expect(page.locator('.pdf-page[data-page="1"] .pdf-canvas')).toBeAttached();
  await page.waitForTimeout(1200);
  const cdp = await page.context().newCDPSession(page);
  const scroller = page.locator('.pdf-scroller');

  // zoom in and let it lay out
  await pinch(cdp, page, 120, 360);
  await expect.poll(() => page.locator('.pdf-track').evaluate((el) => el.style.transform)).toBe('');
  await page.waitForTimeout(600);
  const zoomedTop = await scroller.evaluate((el) => el.scrollTop);

  // pinch all the way out without lifting: the screen must be mostly page, not a small box
  await pinch(cdp, page, 360, 80, false);
  await page.waitForTimeout(120);
  const mid = await page.locator('.pdf-track').evaluate((el) => el.style.transform);
  expect(mid).toMatch(/scale\(0\.\d+\)/);
  expect(await scroller.evaluate((el) => el.style.transform)).toBe('');
  // the scroll position didn't jump while the column shrank
  expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - zoomedTop)).toBeLessThan(2);
  expect(await pageCover(page)).toBeGreaterThan(0.6);

  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => page.locator('.pdf-track').evaluate((el) => el.style.transform)).toBe('');
  // back at the default: no sideways range
  await expect.poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
});

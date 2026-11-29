import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { importAtlas, openAtlas } from './helpers';

/**
 * 2.0.3.6: a pinch was well under 120 Hz on the iPhone. Two causes:
 * 1. `content-visibility: auto` on every page and ghost made the browser re-check each page's
 *    visibility, re-lay out and repaint the column on every frame of the pinch (63 layouts and
 *    ~1 s of main-thread work per 60-step pinch at 4x CPU throttle, 1.8.x).
 * 2. iOS runs page JavaScript at 60 Hz, so a scale written once a frame moves 60 times a second.
 *    Each step is now a short linear transition, which the compositor draws at the display rate.
 * Chromium can show (1) and that (2) is wired up; how it feels at 120 Hz needs the iPhone.
 */

const pts = (cx: number, cy: number, d: number) => [
  { x: cx - d / 2, y: cy, id: 0 },
  { x: cx + d / 2, y: cy, id: 1 },
];

async function start(page: Page) {
  await importAtlas(page);
  await openAtlas(page);
  await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollTop = 6000));
  await page.waitForTimeout(2500); // let the pages around settle and draw
}

async function pinchSteps(cdp: CDPSession, page: Page, d0: number, d1: number, steps: number) {
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(w / 2, h / 2, d0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: pts(w / 2, h / 2, d0 + ((d1 - d0) * i) / steps),
    });
    await page.waitForTimeout(16);
  }
}

const layouts = async (cdp: CDPSession) =>
  (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount')!.value;

for (const [name, d0, d1] of [
  ['in', 150, 380],
  ['out', 380, 120],
] as const) {
  test(`pinching ${name} lays nothing out while the fingers move`, async ({ page }) => {
    await start(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    if (name === 'out') {
      // zoom in first, so there is room to pinch out
      await pinchSteps(cdp, page, 150, 380, 20);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(() => page.locator('.pdf-track').evaluate((el) => el.style.transform)).toBe('');
      await page.waitForTimeout(2000);
    }
    const before = await layouts(cdp);
    await pinchSteps(cdp, page, d0, d1, 40);
    const during = (await layouts(cdp)) - before;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // 2.0.3.5: a layout on every frame (~40 here). Now the start of the gesture at most.
    expect(during).toBeLessThanOrEqual(4);
  });
}

test('each pinch step glides on the compositor: a short linear transition, not a jump', async ({ page }) => {
  await start(page);
  const cdp = await page.context().newCDPSession(page);
  await pinchSteps(cdp, page, 150, 300, 12);
  const s = await page.locator('.pdf-track').evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      fn: cs.transitionTimingFunction,
      ms: parseFloat(cs.transitionDuration) * 1000,
      transform: el.style.transform,
    };
  });
  expect(s.transform).toMatch(/scale\(2(\.\d+)?\)|scale\(1\.\d+\)/);
  expect(s.fn).toBe('linear');
  expect(s.ms).toBeGreaterThanOrEqual(8);
  expect(s.ms).toBeLessThanOrEqual(34);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => page.locator('.pdf-track').evaluate((el) => el.style.transform)).toBe('');
});

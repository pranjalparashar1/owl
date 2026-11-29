/**
 * 2.0.6: big pinches made the book jump pages, and a zoomed page could be dragged past its edges
 * onto the background. iOS also pans the scroll box with two fingers mid-pinch; the drift test
 * emulates that pan, which Chromium doesn't do.
 */
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { importAtlas, openAtlas } from './helpers';

const pts = (cx: number, cy: number, d: number) => [
  { x: cx - d / 2, y: cy, id: 0 },
  { x: cx + d / 2, y: cy, id: 1 },
];

/** Which page is under (x, y), and where in it (0–1 across, 0–1 down). */
const under = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([x, y]) => {
      const el = [...document.querySelectorAll<HTMLElement>('.pdf-page')].find((p) => {
        const r = p.getBoundingClientRect();
        return y >= r.top && y <= r.bottom && x >= r.left && x <= r.right;
      });
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { page: Number(el.dataset.page), fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
    },
    [x, y],
  );

async function pinch(cdp: CDPSession, page: Page, cx: number, cy: number, from: number, to: number, steps = 20, drift = 0) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(cx, cy, from) });
  for (let i = 1; i <= steps; i++) {
    const d = from + ((to - from) * i) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(cx, cy + (drift * i) / steps, d) });
    // iOS pans the scroll box with two fingers as well (touch-action: pan-x pan-y); Chromium
    // doesn't, so the content is dragged along with the fingers here
    if (drift) await page.evaluate((d) => (document.querySelector('.pdf-scroller')!.scrollTop -= d), drift / steps);
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(1200);
}

test('big pinches keep the spot under the fingers', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollTop = 6000));
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const spots: Array<[number, number]> = [
    [w / 2, h / 2],
    [w * 0.3, h * 0.8],
    [w * 0.6, h * 0.25],
  ];
  const log: unknown[] = [];
  for (const [cx, cy] of spots) {
    for (const [a, b] of [
      [60, 300], // in a lot (to the limit)
      [60, 300], // past the limit
      [300, 40], // out a lot
      [300, 40], // past the default
    ]) {
      const before = await under(page, cx, cy);
      await pinch(cdp, page, cx, cy, a, b);
      const after = await under(page, cx, cy);
      const zoom = await page.evaluate(() => document.querySelector<HTMLElement>('.pdf-page')!.offsetWidth);
      log.push({ cx: Math.round(cx), cy: Math.round(cy), a, b, before, after, zoom });
    }
  }
  for (const l of log as Array<{ before: { page: number } | null; after: { page: number } | null; zoom: number }>) {
    expect(l.after?.page).toBe(l.before?.page);
  }
});

test('a pinch whose fingers drift keeps the spot under them', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollTop = 6000));
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const log: unknown[] = [];
  for (const [a, b, drift] of [
    [80, 300, -150],
    [300, 80, 150],
    [80, 300, 150],
    [300, 60, -150],
  ]) {
    const cx = w / 2;
    const cy = h / 2 - drift / 2;
    const s0 = await page.evaluate(() => document.querySelector('.pdf-scroller')!.scrollTop);
    // the spot under the fingers where they end: a point that scrolls with them
    const before = await under(page, cx, cy);
    await pinch(cdp, page, cx, cy, a, b, 20, drift);
    const after = await under(page, cx, cy + drift);
    const s1 = await page.evaluate(() => document.querySelector('.pdf-scroller')!.scrollTop);
    log.push({ a, b, drift, s0, s1, before, after });
  }
  for (const l of log as Array<{ before: { page: number; fy: number }; after: { page: number; fy: number } }>) {
    expect(l.after.page).toBe(l.before.page);
    expect(Math.abs(l.after.fy - l.before.fy)).toBeLessThan(0.03); // was up to 0.17 of a page
  }
});

test('zoomed in, a pan stops at the page edges', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollTop = 6000));
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  await pinch(cdp, page, w / 2, h / 2, 60, 340);
  const edges = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.pdf-scroller')!;
    const out: number[] = [];
    for (const left of [0, 1e6]) {
      el.scrollLeft = left;
      const r = [...document.querySelectorAll('.pdf-page')]
        .map((p) => p.getBoundingClientRect())
        .find((r) => r.top < innerHeight / 2 && r.bottom > innerHeight / 2)!;
      out.push(Math.round(r.left), Math.round(r.right - innerWidth));
    }
    return { out, overscroll: getComputedStyle(el).overscrollBehaviorX };
  });
  // fully left: the page's left edge is the screen's; fully right: its right edge is
  expect(edges.out[0]).toBe(0);
  expect(edges.out[3]).toBe(0);
  expect(edges.overscroll).toBe('none');
});

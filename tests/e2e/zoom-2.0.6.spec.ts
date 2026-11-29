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

test('a second finger starts a pinch mid-pan and mid-fling', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollTop = 6000));
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const width = () => page.evaluate(() => document.querySelector<HTMLElement>('.pdf-page')!.offsetWidth);
  const touch = (type: string, touchPoints: Array<{ x: number; y: number; id: number }>) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints } as never);
  const x = w / 2;
  const y = h / 2;
  for (const lift of [false, true]) {
    await pinch(cdp, page, x, y, 60, 300);
    const zoomed = await width();
    // one finger flicks up fast: still down (a pan) or already lifted (a fling)
    await touch('touchStart', [{ x, y: h * 0.8, id: 0 }]);
    for (let i = 1; i <= 6; i++) {
      await touch('touchMove', [{ x, y: h * 0.8 - i * 50, id: 0 }]);
      await page.waitForTimeout(8);
    }
    const f = { x, y: h * 0.8 - 300, id: 0 };
    if (lift) await touch('touchEnd', []);
    // a second finger (or two new ones) and a pinch out
    const pair = (d: number) =>
      lift
        ? [
            { x: x - d, y, id: 1 },
            { x: x + d, y, id: 2 },
          ]
        : [
            { ...f, x: x - d },
            { x: x + d, y: f.y, id: 1 },
          ];
    if (lift) await touch('touchStart', [pair(150)[0]]);
    await touch('touchStart', pair(150));
    for (let i = 1; i <= 20; i++) {
      await touch('touchMove', pair(150 - i * 6));
      await page.waitForTimeout(16);
    }
    await touch('touchEnd', []);
    await page.waitForTimeout(1200);
    const after = await width();
    expect(after, lift ? 'pinch during a fling' : 'pinch during a pan').toBeLessThan(zoomed * 0.7);
  }
});

test('a pinch right after a pinch takes over while the first one lands', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollTop = 6000));
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const width = () => page.evaluate(() => document.querySelector<HTMLElement>('.pdf-page')!.offsetWidth);
  const fit = await width();
  // in, lift, and straight away (no wait for the landing) out again
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(w / 2, h / 2, 60) });
  for (let i = 1; i <= 15; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(w / 2, h / 2, 60 + i * 16) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(40);
  const before = await under(page, w / 2, h / 2);
  await pinch(cdp, page, w / 2, h / 2, 300, 150);
  const after = await under(page, w / 2, h / 2);
  const zoomedOut = await width();
  // it zoomed (the second pinch wasn't wiped by the first one's layout) and kept its spot
  expect(zoomedOut).toBeGreaterThan(fit);
  expect(await page.locator('.pdf-scroller.pdf-pinching').count()).toBe(0);
  expect(after?.page).toBe(before?.page);
  expect(Math.abs((after?.fy ?? 0) - (before?.fy ?? 0))).toBeLessThan(0.05);
});

test('a pinch on a gliding page takes over where the page is', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollTop = 3000));
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const width = () => page.evaluate(() => document.querySelector<HTMLElement>('.pdf-page')!.offsetWidth);
  const fit = await width();
  // a flick: the finger lifts, then the "momentum" (Chromium has none; this one, like iOS's,
  // stops when overflow goes hidden) is taken over by Owl's glide
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 400 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.evaluate(() => {
    const sc = document.querySelector<HTMLElement>('.pdf-scroller')!;
    let v = 3000;
    let last = performance.now();
    const step = (t: number) => {
      if (sc.style.overflow === 'hidden' || document.querySelector<HTMLElement>('.pdf-track')!.style.transform) return;
      sc.scrollTop += (v * (t - last)) / 1000;
      v *= 0.97;
      last = t;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  await page.waitForTimeout(400); // mid-glide
  const moving = await page.locator('.pdf-track').evaluate((el) => getComputedStyle(el).transform);
  expect(moving).not.toBe('none');
  // the fingers land: the glide stops right there
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(w / 2, h / 2, 60) });
  const before = await under(page, w / 2, h / 2);
  for (let i = 1; i <= 20; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(w / 2, h / 2, 60 + i * 9) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(1200);
  const after = await under(page, w / 2, h / 2);
  expect(await width()).toBeGreaterThan(fit * 1.5);
  expect(after?.page).toBe(before?.page);
  expect(Math.abs((after?.fy ?? 0) - (before?.fy ?? 0))).toBeLessThan(0.03);
  // and the glide stopped where the touch caught it
  const t0 = await page.evaluate(() => document.querySelector('.pdf-scroller')!.scrollTop);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => document.querySelector('.pdf-scroller')!.scrollTop)).toBe(t0);
});

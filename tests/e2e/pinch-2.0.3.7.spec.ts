import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { importAtlas, openAtlas } from './helpers';

/**
 * 2.0.3.7: after a pinch, text went blurry and the page lagged into place (iPhone, 2.0.3.6).
 * 1. The moment the zoom was laid out for real, every full-resolution tile was dropped, so the
 *    screen fell back to the old page canvas (2x, 2.2 MP cap) stretched to the new zoom: a step
 *    down from the sharp tile that was on screen mid-pinch. The new tile waited behind five page
 *    canvases (the current page and two either side).
 * 2. The spring back scaled around the fingers, then the layout put the page where it belongs
 *    (centred at the default zoom, edges inside the scroll range): the page jumped sideways after
 *    the fingers lifted.
 * Measured in Chromium at 4x CPU throttle; how it feels needs the iPhone.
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
  await expect(page.locator('.pdf-detail').first()).toBeAttached();
}

async function pinch(cdp: CDPSession, page: Page, cx: number, d0: number, d1: number, steps = 30) {
  const { h } = await page.evaluate(() => ({ h: innerHeight }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(cx, h / 2, d0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: pts(cx, h / 2, d0 + ((d1 - d0) * i) / steps),
    });
    await page.waitForTimeout(16);
  }
}

/** Starts recording, once a frame: the track's transform, the tiles on screen, the page's rect. */
const record = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __rec: unknown[]; __stop: boolean; __long: number[] };
    w.__rec = [];
    w.__long = [];
    w.__stop = false;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push(e.duration))).observe({
      type: 'longtask',
    });
    const t0 = performance.now();
    const old = new Set(document.querySelectorAll('.pdf-detail'));
    const loop = () => {
      if (w.__stop) return;
      const track = document.querySelector<HTMLElement>('.pdf-track')!;
      const midY = innerHeight / 2;
      // the page under the middle of the screen
      const pg = [...document.querySelectorAll<HTMLElement>('.pdf-scrolled .pdf-page')].find((p) => {
        const r = p.getBoundingClientRect();
        return r.top <= midY && r.bottom >= midY;
      });
      const r = pg?.getBoundingClientRect();
      const tiles = pg ? [...pg.querySelectorAll('.pdf-detail')] : [];
      w.__rec.push({
        t: performance.now() - t0,
        tf: track.style.transform,
        left: r?.left ?? 0,
        top: r?.top ?? 0,
        width: r?.width ?? 0,
        tiles: tiles.length,
        fresh: tiles.filter((c) => !old.has(c)).length,
      });
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });

type Rec = { t: number; tf: string; left: number; top: number; width: number; tiles: number; fresh: number };
const stop = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __rec: Rec[]; __stop: boolean; __long: number[] };
    w.__stop = true;
    return { rec: w.__rec, long: w.__long };
  });

/** What happened once the pinch was laid out for real. */
function analyse(rec: Rec[], long: number[]) {
  const commit = rec.findIndex((r, i) => i > 0 && rec[i - 1].tf && !r.tf);
  const before = rec[commit - 1];
  const at = rec[commit];
  const sharp = rec.find((r, i) => i >= commit && r.fresh > 0);
  let slow = 0;
  for (let i = commit; i < rec.length; i++) if (rec[i].t - rec[i - 1].t > 25) slow++;
  return {
    /** How far the page jumps between the last preview frame and the laid-out one. */
    jump: Math.round(Math.max(Math.abs(at.left - before.left), Math.abs(at.top - before.top))),
    /** Frames at the commit with no full-resolution tile on the page (the blur step). */
    blurFrames: rec.slice(commit, sharp ? rec.indexOf(sharp) : rec.length).filter((r) => !r.tiles).length,
    /** Commit to a tile drawn at the new zoom. */
    sharpMs: sharp ? Math.round(sharp.t - at.t) : Infinity,
    slowFrames: slow,
    longMs: Math.round(long.reduce((a, b) => a + b, 0)),
  };
}

async function measure(page: Page, cdp: CDPSession, cx: number, d0: number, d1: number) {
  await record(page);
  await pinch(cdp, page, cx, d0, d1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => page.locator('.pdf-track').evaluate((el) => el.style.transform), { timeout: 5000 }).toBe('');
  await page.waitForTimeout(3000);
  const { rec, long } = await stop(page);
  return analyse(rec, long);
}

test.describe('after a pinch', () => {
  test.beforeEach(async ({ page }) => {
    await start(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    (page as unknown as { cdp: CDPSession }).cdp = cdp;
  });

  test('pinching in keeps the screen sharp and lands a new tile first', async ({ page }) => {
    const cdp = (page as unknown as { cdp: CDPSession }).cdp;
    const w = await page.evaluate(() => innerWidth);
    const m = await measure(page, cdp, w / 2, 150, 330);
    console.log('pinch in', JSON.stringify(m));
    expect(m.blurFrames).toBe(0);
    expect(m.sharpMs).toBeLessThan(1000);
    expect(m.jump).toBeLessThanOrEqual(2);
  });

  test('pinching out past the default springs back to it without a sideways jump', async ({ page }) => {
    const cdp = (page as unknown as { cdp: CDPSession }).cdp;
    const w = await page.evaluate(() => innerWidth);
    // zoom in off-centre first, so there is room (and a reason) to jump
    await pinch(cdp, page, w * 0.3, 150, 330);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => page.locator('.pdf-track').evaluate((el) => el.style.transform)).toBe('');
    await page.waitForTimeout(2500);
    const m = await measure(page, cdp, w * 0.3, 330, 90);
    console.log('pinch out to default', JSON.stringify(m));
    expect(m.jump).toBeLessThanOrEqual(2);
    expect(m.blurFrames).toBe(0);
  });

  test('pinching out part way near an edge lands where it is laid out', async ({ page }) => {
    const cdp = (page as unknown as { cdp: CDPSession }).cdp;
    const w = await page.evaluate(() => innerWidth);
    await pinch(cdp, page, w / 2, 120, 380);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => page.locator('.pdf-track').evaluate((el) => el.style.transform)).toBe('');
    await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollLeft = 0));
    await page.waitForTimeout(2500);
    const m = await measure(page, cdp, w * 0.15, 300, 230);
    console.log('pinch out part way', JSON.stringify(m));
    expect(m.jump).toBeLessThanOrEqual(2);
  });
});

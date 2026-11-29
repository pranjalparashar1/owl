import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { importAtlas, openAtlas } from './helpers';

/**
 * 2.0.3.8: a pinch was still choppy on the iPhone while the fingers moved (2.0.3.7). The pinch
 * scales the column of pages, and a scaled layer's own painted content is re-drawn at each new
 * scale: every step re-drew the previews behind the canvases (720 px JPEGs), the page shadows,
 * the ghost column's thumbs and the text layers. Chromium shows it too: 184 raster jobs in a
 * 60-step pinch. Now only the bitmaps (canvases and tiles, resampled by the GPU) and flat page
 * colour show while it scales. Measured in Chromium; how it feels needs the iPhone.
 */

const pts = (cx: number, cy: number, d: number) => [
  { x: cx - d / 2, y: cy, id: 0 },
  { x: cx + d / 2, y: cy, id: 1 },
];

async function start(page: Page) {
  await importAtlas(page);
  await openAtlas(page);
  await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollTop = 6000));
  await page.waitForTimeout(2500);
}

async function pinchSteps(cdp: CDPSession, page: Page, steps: number) {
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(w / 2, h / 2, 150) });
  for (let i = 1; i <= steps; i++) {
    const d = i <= steps / 2 ? 150 + (360 * i) / steps : 330 - (460 * (i - steps / 2)) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(w / 2, h / 2, d) });
    await page.waitForTimeout(16);
  }
}

test('while a pinch scales the pages, nothing painted with images is left to re-draw', async ({ page }) => {
  await start(page);
  const cdp = await page.context().newCDPSession(page);
  await pinchSteps(cdp, page, 10);
  const s = await page.evaluate(() => {
    const visible = (el: Element) => getComputedStyle(el).visibility === 'visible';
    const imaged = [...document.querySelectorAll('.pdf-track *')].filter(
      (el) => visible(el) && getComputedStyle(el).backgroundImage !== 'none',
    ).length;
    const text = [...document.querySelectorAll('.textLayer')].filter(visible).length;
    const shadows = [...document.querySelectorAll('.pdf-page')].filter((el) => getComputedStyle(el).boxShadow !== 'none').length;
    const canvases = [...document.querySelectorAll('.pdf-page > canvas')].filter(visible).length;
    return { imaged, text, shadows, canvases };
  });
  expect(s).toEqual({ imaged: 0, text: 0, shadows: 0, canvases: s.canvases });
  expect(s.canvases).toBeGreaterThan(0); // the bitmaps stay on screen
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  // everything comes back with the new layout
  await expect(page.locator('.pdf-scroller')).not.toHaveClass(/pdf-pinching/);
  await expect(page.locator('.textLayer').first()).toBeVisible();
});

test('a 60-step pinch re-rasterises almost nothing', async ({ page }) => {
  await start(page);
  const cdp = await page.context().newCDPSession(page);
  const events: Array<{ name: string; dur?: number }> = [];
  cdp.on('Tracing.dataCollected', (d) => events.push(...(d.value as typeof events)));
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,disabled-by-default-devtools.timeline,cc',
    transferMode: 'ReportEvents',
  });
  await pinchSteps(cdp, page, 60);
  await cdp.send('Tracing.end');
  await done;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const raster = events.filter((e) => e.name === 'RasterTask');
  const ms = raster.reduce((a, e) => a + (e.dur ?? 0), 0) / 1000;
  console.log('raster jobs mid-pinch', raster.length, `${Math.round(ms)} ms`);
  // 2.0.3.7: ~120 jobs, ~39 ms; now ~26 flat fills, ~3 ms
  expect(raster.length).toBeLessThan(60);
});

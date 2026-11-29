import { expect, test } from '@playwright/test';
import { INSET_TOP, importChronicle, openChronicle, showReaderBars, withPortraitInsets } from './helpers';

/**
 * 2.0.4.13, from the iPhone recording: only the part of the top bar's slide below the clock band
 * is clear on screen; above it iOS blurs the bar. The show spends ~13 frames there; the hide used
 * to spend 1–2. Now the hide moves from its first frame and stays in the clear part as long as
 * the show does, fully opaque, and only fades once it reaches the band.
 */
test('the top bar hides over as many clear frames as it shows, moving from the first frame', async ({ page }) => {
  await withPortraitInsets(page);
  await importChronicle(page);
  await openChronicle(page);
  await showReaderBars(page);
  const band = INSET_TOP * 1.45;

  const run = async () => {
    await page.evaluate(() => {
      const h = document.querySelector<HTMLElement>('.reader-shell header')!;
      const w = window as unknown as { __b: [number, number][] };
      w.__b = [];
      const t0 = performance.now();
      const tick = (t: number) => {
        w.__b.push([h.getBoundingClientRect().bottom, Number(getComputedStyle(h).opacity)]);
        if (t - t0 < 700) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.mouse.click(195, 420);
    await page.waitForTimeout(800);
    const f = await page.evaluate(() => (window as unknown as { __b: [number, number][] }).__b);
    const moving = f.map(([y], i) => (i ? Math.abs(y - f[i - 1][0]) >= 0.5 : false));
    // frames that move while the bar's bottom edge is in the clear part of the screen
    const clear = f.filter(([y], i) => moving[i] && Math.max(y, f[i - 1][0]) > band + 1).length;
    return { f, moving, clear };
  };

  const hide = await run();
  const show = await run();
  expect(show.clear).toBeGreaterThanOrEqual(8);
  expect(hide.clear).toBeGreaterThanOrEqual(show.clear - 3);
  // no wait: it moves on the first frame after the tap's commit, as the show does
  expect(hide.moving.indexOf(true)).toBeLessThanOrEqual(show.moving.indexOf(true));
  // fully opaque while clear of the band; it fades only above it
  for (const [y, o] of hide.f) if (y > band + 8) expect(o).toBeGreaterThan(0.95);
});

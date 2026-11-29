import { expect, test } from '@playwright/test';
import { INSET_TOP, importChronicle, openChronicle, showReaderBars, withPortraitInsets } from './helpers';

/**
 * 2.0.4.12: on the iPhone the top bar's hide showed for 1–2 frames and its show for ~13. Past the
 * clock band iOS blurs whatever is there, so only the last ~37 px of the bar's 122 px slide were on
 * screen: the show's slow end, but the hide's fast start. The bar now tucks under the band (which
 * sits above it, bar-coloured while the bars are out), so every pixel of travel is on screen and
 * hide and show play the same frames.
 */
test('the top bar tucks under the clock band, and hide and show move over the same frames', async ({ page }) => {
  await withPortraitInsets(page);
  await importChronicle(page);
  await openChronicle(page);
  await showReaderBars(page);
  const band = INSET_TOP * 1.45;

  // frames on which the bar visibly moves (half a pixel or more), while a tap hides or shows it
  const visibleFrames = async () => {
    await page.evaluate(() => {
      const h = document.querySelector('.reader-shell header')!;
      const w = window as unknown as { __b: number[] };
      w.__b = [];
      const t0 = performance.now();
      const tick = (t: number) => {
        w.__b.push(h.getBoundingClientRect().bottom);
        if (t - t0 < 700) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.mouse.click(195, 420);
    await page.waitForTimeout(800);
    const b = await page.evaluate(() => (window as unknown as { __b: number[] }).__b);
    return b.filter((y, i) => i > 0 && Math.abs(y - b[i - 1]) >= 0.5).length;
  };

  const hide = await visibleFrames();
  // tucked: the bar's bottom edge is the band's bottom edge, and the band covers the rest
  const tucked = await page.evaluate(() => document.querySelector('.reader-shell header')!.getBoundingClientRect().bottom);
  expect(tucked).toBeCloseTo(band, 0);
  const z = await page.evaluate(() =>
    ['.clock-band', '.reader-shell header'].map((s) => Number(getComputedStyle(document.querySelector(s)!).zIndex)),
  );
  expect(z[0]).toBeGreaterThan(z[1]);

  const show = await visibleFrames();
  expect(show).toBeGreaterThan(8);
  expect(hide).toBeGreaterThanOrEqual(show - 2);
});

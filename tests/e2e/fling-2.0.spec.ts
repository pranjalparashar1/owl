import { expect, test } from '@playwright/test';
import { importAtlas, openAtlas } from './helpers';

/**
 * 2.0: pages are drawn in workers while the reader scrolls, so a hard fling lands on drawn
 * pages instead of stand-ins (1.9.3, same fling at 4x CPU throttle: 79% of the screen).
 * Chromium emulation; WebKit falls back to the main thread if its workers can't draw.
 */
test('a 6,000 px/s fling is drawn while it runs', async ({ page }) => {
  test.setTimeout(90_000);
  await importAtlas(page);
  await openAtlas(page);
  await page.waitForTimeout(3000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const v = 6000;
  const decay = 0.3;
  const out = await page.evaluate(
    ({ v, decay }) =>
      new Promise<{ soft: number; worst: number; long: number; frames: number; pool: boolean }>((resolve) => {
        const sc = document.querySelector<HTMLElement>('.pdf-scroller')!;
        const sr = sc.getBoundingClientRect();
        const share = () => {
          let soft = 0;
          for (const el of document.querySelectorAll<HTMLElement>('.pdf-page, .pdf-spacer')) {
            const r = el.getBoundingClientRect();
            const h = Math.min(r.bottom, sr.bottom) - Math.max(r.top, sr.top);
            if (h <= 0) continue;
            if (!(el.classList.contains('pdf-page') && el.querySelector('.pdf-canvas'))) soft += h;
          }
          return Math.min(1, soft / sr.height);
        };
        let last = performance.now();
        const t0 = last;
        let sum = 0;
        let n = 0;
        let worst = 0;
        let long = 0;
        const step = (t: number) => {
          const dt = (t - last) / 1000;
          if (t - last > 50) long++;
          last = t;
          sc.scrollTop += v * dt;
          v *= Math.pow(decay, dt);
          if (t - t0 > 300) {
            const s = share();
            sum += s;
            n++;
            worst = Math.max(worst, s);
          }
          if (t - t0 < 4000) requestAnimationFrame(step);
          else resolve({ soft: sum / n, worst, long, frames: n, pool: false });
        };
        requestAnimationFrame(step);
      }),
    { v, decay },
  );
  expect(out.soft).toBeLessThan(0.15);
});

import { expect, test, type Page } from '@playwright/test';
import { importAtlas, openAtlas } from './helpers';

/**
 * 1.9.2: a released fling faster than 7,000 px/s is reined in. 2.0.6.2: Owl takes over every
 * fling (WebKit drops the touches that stop a native one, so a pinch couldn't start): it stops
 * iOS's momentum (one frame of overflow hidden) and glides on itself, capped. Chromium has no native momentum, so the
 * "momentum" here is a rAF loop that, like iOS, dies the moment overflow goes hidden.
 */

/** Lifts a finger off the scroller (a tap with no movement), as at the end of a flick. */
async function release(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 400 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** Fake momentum from `v0` px/s; returns the fastest speed seen after Owl took over (or 0) and
 * whether it did. */
const momentum = (v0: number) =>
  new Promise<{ took: boolean; fastest: number; travelled: number }>((resolve) => {
    const sc = document.querySelector<HTMLElement>('.pdf-scroller')!;
    const start = sc.scrollTop;
    let took = false;
    // Owl sets overflow hidden and clears it in the same task, so look at the old values
    new MutationObserver((records) => {
      if (records.some((r) => r.oldValue?.includes('hidden'))) took = true;
    }).observe(sc, { attributes: true, attributeFilter: ['style'], attributeOldValue: true });
    let v = v0;
    let last = performance.now();
    let lastTop = sc.scrollTop;
    let fastest = 0;
    let quiet = 0;
    const step = (t: number) => {
      const dt = (t - last) / 1000;
      last = t;
      if (!took && v > 60) {
        sc.scrollTop += v * dt;
        v *= Math.pow(0.135, dt);
      } else if (took && dt > 0) {
        fastest = Math.max(fastest, Math.abs(sc.scrollTop - lastTop) / dt);
      }
      quiet = sc.scrollTop === lastTop ? quiet + 1 : 0;
      lastTop = sc.scrollTop;
      if (quiet < 10) requestAnimationFrame(step);
      else resolve({ took, fastest, travelled: sc.scrollTop - start });
    };
    requestAnimationFrame(step);
  });

test('Owl takes over every fling, capped at 7,000 px/s, and lands it in the scroll offset', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await page.waitForTimeout(1000);
  const top = () => page.locator('.pdf-scroller').evaluate((el) => el.scrollTop);

  for (const [v0, lo, hi] of [
    [25_000, 2000, 4200], // capped: ~3,500 px; uncapped it would travel ~12,500
    [4000, 1000, 2400], // ~2,000 px, like iOS's own (less when a loaded runner samples it late)
  ]) {
    await release(page);
    const start = await top();
    const m = await page.evaluate(momentum, v0);
    expect(m.took).toBe(true);
    // the glide moves the track on the compositor, then the offset takes the distance
    await expect.poll(() => page.locator('.pdf-track').evaluate((el) => el.style.transform), { timeout: 5000 }).toBe('');
    const travelled = (await top()) - start;
    expect(travelled).toBeGreaterThan(lo);
    expect(travelled).toBeLessThan(hi);
    await page.waitForTimeout(400);
  }
});

test('a jump far into the book is never capped', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await release(page);
  const before = await page.locator('.pdf-scroller').evaluate((el) => el.scrollTop);
  await page.locator('.pdf-scroller').evaluate((el) => (el.scrollTop += 60_000));
  await page.waitForTimeout(300);
  const after = await page.locator('.pdf-scroller').evaluate((el) => el.scrollTop);
  expect(after - before).toBeGreaterThan(59_000);
});

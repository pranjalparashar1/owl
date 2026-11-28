import { expect, test, type Page } from '@playwright/test';
import { importAtlas, openAtlas } from './helpers';

/**
 * 1.9.2: a released fling faster than 7,000 px/s is reined in. Owl stops iOS's momentum (one
 * frame of overflow hidden) and glides on from the cap. Chromium has no native momentum, so the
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

test('a very fast fling is capped; an ordinary one is left to iOS', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await page.waitForTimeout(1000);

  await release(page);
  const hard = await page.evaluate(momentum, 25_000);
  expect(hard.took).toBe(true);
  expect(hard.fastest).toBeLessThan(7000 * 1.15);
  // uncapped, 25,000 px/s at this decay would travel ~12,500 px
  expect(hard.travelled).toBeLessThan(6000);
  expect(hard.travelled).toBeGreaterThan(1500);

  await page.waitForTimeout(500);
  await release(page);
  const easy = await page.evaluate(momentum, 4000);
  expect(easy.took).toBe(false);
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

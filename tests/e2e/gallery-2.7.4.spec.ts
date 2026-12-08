import { expect, test } from '@playwright/test';
import { closeFingers, fingers, openInSpread } from './helpers';

/**
 * 2.7.4 (pranjal: the pinch into the gallery still wasn't smooth). The wall is hung while the reader
 * rests on a page (out of sight, not painted), so a pinch only re-aims it; a pinch that springs back
 * leaves it hung for the next one. The haptic itself can only be felt on the iPhone.
 */

test('the wall is hung at rest, re-aimed by a pinch, and kept when the pinch springs back', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');

  // resting on a page: the wall is hung, hidden, with the page's frame in it
  const rest = page.locator(".gallery[data-standby='rest']");
  await expect(rest).toHaveCount(1, { timeout: 15_000 });
  await expect(rest).toBeHidden();
  expect(await rest.locator('.gallery-piece').count()).toBeGreaterThan(0);
  await expect(page.getByRole('dialog', { name: /^Gallery/ })).toHaveCount(0);

  // a slight pinch that springs back: the same wall stays hung (not built again)
  await page.evaluate(() => ((window as unknown as { __wall: Element | null }).__wall = document.querySelector('.gallery')));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(240) });
  await closeFingers(cdp, page, 240, 225, 3);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('.sp-view[data-pinch]')).toHaveCount(0);
  await expect(rest).toHaveCount(1);
  expect(
    await page.evaluate(() => (window as unknown as { __wall: Element | null }).__wall === document.querySelector('.gallery')),
  ).toBe(true);

  // a real pinch opens that wall
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(240) });
  await closeFingers(cdp, page, 240, 90, 8);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByRole('dialog', { name: /^Gallery/ })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { __wall: Element | null }).__wall === document.querySelector('.gallery')),
  ).toBe(true);
});

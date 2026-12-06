import { expect, test, type CDPSession, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2.7.4 (pranjal: the pinch into the gallery still wasn't smooth). The wall is hung while the reader
 * rests on a page (out of sight, not painted), so a pinch only re-aims it; a pinch that springs back
 * leaves it hung for the next one. The haptic itself can only be felt on the iPhone.
 */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

const at = (d: number) => [
  { x: 196 - d / 2, y: 420, id: 0 },
  { x: 196 + d / 2, y: 420, id: 1 },
];
async function close(cdp: CDPSession, page: Page, from: number, to: number, steps: number) {
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(from + ((to - from) * i) / steps) });
    await page.waitForTimeout(20);
  }
}

test('the wall is hung at rest, re-aimed by a pinch, and kept when the pinch springs back', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, 'novel.pdf'));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));

  // resting on a page: the wall is hung, hidden, with the page's frame in it
  const rest = page.locator(".gallery[data-standby='rest']");
  await expect(rest).toHaveCount(1, { timeout: 15_000 });
  await expect(rest).toBeHidden();
  expect(await rest.locator('.gallery-piece').count()).toBeGreaterThan(0);
  await expect(page.getByRole('dialog', { name: /^Gallery/ })).toHaveCount(0);

  // a slight pinch that springs back: the same wall stays hung (not built again)
  await page.evaluate(() => ((window as unknown as { __wall: Element | null }).__wall = document.querySelector('.gallery')));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(240) });
  await close(cdp, page, 240, 225, 3);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('.sp-view[data-pinch]')).toHaveCount(0);
  await expect(rest).toHaveCount(1);
  expect(
    await page.evaluate(() => (window as unknown as { __wall: Element | null }).__wall === document.querySelector('.gallery')),
  ).toBe(true);

  // a real pinch opens that wall
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(240) });
  await close(cdp, page, 240, 90, 8);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByRole('dialog', { name: /^Gallery/ })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { __wall: Element | null }).__wall === document.querySelector('.gallery')),
  ).toBe(true);
});

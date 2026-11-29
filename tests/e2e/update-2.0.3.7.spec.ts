import { expect, test, type Page } from '@playwright/test';
import { importAtlas } from './helpers';

/**
 * 2.0.3.7: the "New version available" toast spanned the screen, and Update gave no feedback: the
 * screen blinked and the app was new. Now it's a compact pill; Update grows a tick, fades to a
 * pulsing skeleton of the screen, reloads under it, and the new version paints the skeleton
 * first before the real screen shows through. The blink itself: the theme was set by React after
 * the first paint, so a reload painted one frame without the theme's colours.
 * Service workers are blocked in tests, so the toast is asked for with a test-only event.
 */

const offerUpdate = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('owl:test-update')));

test('the update toast is a compact pill, not the width of the screen', async ({ page }) => {
  await page.goto('/');
  await offerUpdate(page);
  const toast = page.locator('.update-toast');
  await expect(toast).toBeVisible();
  const { w, vw, mid } = await toast.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { w: r.width, vw: innerWidth, mid: r.left + r.width / 2 };
  });
  // 2.0.3.6: inset-x-3, so 366 of 390 px
  expect(w).toBeLessThan(vw * 0.75);
  expect(Math.abs(mid - vw / 2)).toBeLessThan(2);
  await expect(toast.getByRole('button', { name: 'Update', exact: true })).toBeVisible();
});

test('Update shows a tick, then a pulsing skeleton that outlasts the reload, then the library', async ({ page }) => {
  await importAtlas(page);
  await offerUpdate(page);
  const nav = page.waitForEvent('framenavigated');
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.locator('.update-tick')).toBeVisible();
  await expect(page.locator('.update-curtain .skeleton').first()).toBeVisible();
  await nav;
  // the new version starts on the skeleton (before the library has even listed its books)…
  await expect(page.locator('.update-curtain .skeleton').first()).toBeAttached({ timeout: 2000 });
  // …and then the library shows through
  await expect(page.locator('.update-curtain')).toHaveCount(0, { timeout: 4000 });
  await expect(page.getByRole('button', { name: /Open / })).toBeVisible();
  // only once: a later reload starts straight on the library
  await page.reload();
  await expect(page.getByRole('button', { name: /Open / })).toBeVisible();
  await expect(page.locator('.update-curtain')).toHaveCount(0);
});

test('the theme is on the page before the app runs, so a reload never flashes', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'black' })));
  // stop the app's script: what's left is what the first frame of a reload paints
  await page.route(/\/assets\/index-.*\.js$/, (r) => r.abort());
  await page.reload();
  const s = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    bg: getComputedStyle(document.body).backgroundColor,
  }));
  expect(s.theme).toBe('black');
  expect(s.bg).toBe('rgb(0, 0, 0)');
});

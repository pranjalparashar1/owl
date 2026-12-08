import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { FIX, OPEN_WALL, openInSpread, pinch } from './helpers';

/** 2.7.5: the gallery's deep wall, one flat colour (2.7.5.1: no gradient, no Chapter scrub). */

const pinchClosed = (page: Page) => pinch(page, 240, 90, 12, 24);

test('the wall is one flat colour', { tag: '@smoke' }, async ({ page }) => {
  await openInSpread(page, path.join(FIX, 'lantern.epub'));
  await pinchClosed(page);
  const wall = page.locator(OPEN_WALL);
  await expect(wall).toBeVisible();
  // 2.7.5.3: Light's plaster wall, its words Light's ink, and no gradient on it or its head
  const look = await wall.evaluate((el) => {
    const cs = getComputedStyle(el);
    const head = getComputedStyle(el.querySelector('.gallery-head')!);
    return { bg: cs.backgroundColor, image: cs.backgroundImage, headImage: head.backgroundImage, ink: cs.color };
  });
  expect(look).toEqual({ bg: 'rgb(235, 229, 220)', image: 'none', headImage: 'none', ink: 'rgb(28, 25, 23)' });
  await expect(wall.locator('.gallery-rail')).toHaveCount(0);
  // once the page has landed in its frame, Escape goes back
  await expect(wall.locator('.gallery-mini', { hasText: /\w{3,}/ }).first()).toBeVisible();
  await expect(wall.locator('.gallery-frame[data-away]')).toHaveCount(0);
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await expect(page.locator(OPEN_WALL)).toHaveCount(0);
});

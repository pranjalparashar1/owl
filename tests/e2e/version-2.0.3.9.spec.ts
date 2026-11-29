import { expect, test } from '@playwright/test';
import { OWL_VERSION, importAtlas } from './helpers';

/**
 * 2.0.3.9: the version sat after the last book, so on a full shelf it was out of sight. It now
 * stays at the bottom of the library screen, so a glance says whether an update has landed.
 */
test('the version stays at the bottom of the library screen', { tag: '@smoke' }, async ({ page }) => {
  await importAtlas(page);
  const version = page.getByRole('button', { name: OWL_VERSION, exact: true });
  await expect(version).toBeVisible();
  const vh = page.viewportSize()!.height;
  const box = (await version.boundingBox())!;
  expect(box.y + box.height).toBeGreaterThan(vh - 48);
  expect(box.y + box.height).toBeLessThanOrEqual(vh);
  // still there after scrolling the shelf
  await page.mouse.wheel(0, 2000);
  expect((await version.boundingBox())!.y).toBeCloseTo(box.y, 0);
});

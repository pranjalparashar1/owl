import { expect, test } from '@playwright/test';
import { OWL_VERSION, importAtlas } from './helpers';

/**
 * 2.0.3.8: on the iPhone, installing 2.0.3.7 showed no tick and no updating screen. That update
 * ran the 2.0.3.6 code, which had neither; the new flow shows from the next update on. To see it
 * any time, the version under the library shows the pill (its Update reloads the same version),
 * and the "just updated" flag is in localStorage, which survives however iOS reloads a Home
 * Screen app. Service workers are blocked in tests.
 */

test('the version under the library shows the update pill, and its Update plays the whole flow', async ({ page }) => {
  await importAtlas(page);
  const version = page.getByRole('button', { name: /^Owl \d+\.\d+\.\d+\.\d+$/ });
  await expect(version).toHaveText(OWL_VERSION);
  await version.click();
  await expect(page.locator('.update-toast')).toBeVisible();
  const nav = page.waitForEvent('framenavigated');
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.locator('.update-tick')).toBeVisible();
  await expect(page.locator('.update-curtain .skeleton').first()).toBeVisible();
  await nav;
  await expect(page.locator('.update-curtain .skeleton').first()).toBeAttached({ timeout: 2000 });
  await expect(page.locator('.update-curtain')).toHaveCount(0, { timeout: 4000 });
  await expect(page.getByRole('button', { name: /Open / })).toBeVisible();
  // the flag was read once and cleared
  expect(await page.evaluate(() => localStorage.getItem('owl.updating'))).toBeNull();
});

test('an update started by 2.0.3.7 (its flag in sessionStorage) still lands on the skeleton', async ({ page }) => {
  await importAtlas(page);
  await page.evaluate(() => sessionStorage.setItem('owl.updating', JSON.stringify({ at: Date.now(), screen: 'library' })));
  await page.reload();
  await expect(page.locator('.update-curtain .skeleton').first()).toBeAttached({ timeout: 2000 });
  await expect(page.locator('.update-curtain')).toHaveCount(0, { timeout: 4000 });
});

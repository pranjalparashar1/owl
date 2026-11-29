import { expect, test } from '@playwright/test';
import { OWL_VERSION, importAtlas } from './helpers';

/**
 * 2.0.3.8: on the iPhone, installing 2.0.3.7 showed no tick and no updating screen. That update
 * ran the 2.0.3.6 code, which had neither; the new flow shows from the next update on. To see it
 * any time, the version under the library shows the pill (its Update reloads the same version),
 * and the "just updated" flag is in localStorage, which survives however iOS reloads a Home
 * Screen app. Service workers are blocked in tests.
 */

test('the version under the library is plain text (2.0.4.13)', async ({ page }) => {
  await importAtlas(page);
  await expect(page.getByText(OWL_VERSION, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: OWL_VERSION })).toHaveCount(0);
});

test('an update started by 2.0.3.7 (its flag in sessionStorage) still lands on the skeleton', async ({ page }) => {
  await importAtlas(page);
  await page.evaluate(() => sessionStorage.setItem('owl.updating', JSON.stringify({ at: Date.now(), screen: 'library' })));
  await page.reload();
  await expect(page.locator('.update-curtain .skeleton').first()).toBeAttached({ timeout: 2000 });
  await expect(page.locator('.update-curtain')).toHaveCount(0, { timeout: 4000 });
});

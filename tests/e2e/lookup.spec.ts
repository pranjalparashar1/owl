import { expect, test } from '@playwright/test';
import { importAtlas, mockWikipedia, openAtlas, selectionText, selectWord, tapPill } from './helpers';

test.beforeEach(async ({ page }) => {
  await mockWikipedia(page);
});

test('the pill opens the drawer and clears the selection', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await selectWord(page, 'Blenheim', 1);
  const drawer = await tapPill(page, 'Blenheim');
  await expect(drawer).toContainText('Blenheim is a village in Bavaria');
  expect(await selectionText(page)).toBe('');
});

test('disambiguation: tapping a candidate opens that article', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await selectWord(page, 'Mercury', 1);
  const drawer = await tapPill(page, 'Mercury');
  await expect(drawer.getByRole('button', { name: /Mercury \(planet\)/ })).toBeVisible();
  await drawer.getByRole('button', { name: /Mercury \(planet\)/ }).click();
  await expect(drawer).toContainText('Mercury is the first planet from the Sun');
  await drawer.getByRole('button', { name: 'Back to results' }).click();
  await expect(drawer.getByRole('button', { name: /Mercury \(planet\)/ })).toBeVisible();
});

test('offline: a cached lookup still opens; refresh fetches a new copy', async ({ page }) => {
  const mock = await mockWikipedia(page);
  await importAtlas(page);
  await openAtlas(page);
  await selectWord(page, 'Blenheim', 1);
  let drawer = await tapPill(page, 'Blenheim');
  await expect(drawer).toContainText('(v1)');
  await drawer.getByRole('button', { name: 'Close lookup' }).click();

  mock.mode = 'offline';
  await selectWord(page, 'Blenheim', 1);
  drawer = await tapPill(page, 'Blenheim');
  await expect(drawer).toContainText('(v1)');
  await expect(drawer).toContainText('Saved offline');

  mock.mode = 'ok';
  mock.version = 'v2';
  await drawer.getByRole('button', { name: 'Expand lookup' }).click();
  await drawer.getByRole('button', { name: 'Refresh from Wikipedia' }).click();
  await expect(drawer).toContainText('(v2)');
});

test('a 503 from Wikipedia shows Retry, which recovers', async ({ page }) => {
  const mock = await mockWikipedia(page);
  mock.mode = '503';
  await importAtlas(page);
  await openAtlas(page);
  await selectWord(page, 'Blenheim', 1);
  const drawer = await tapPill(page, 'Blenheim');
  await expect(drawer).toContainText("Wikipedia isn't responding");
  await expect(drawer).not.toContainText('No Wikipedia article found');
  mock.mode = 'ok';
  await drawer.getByRole('button', { name: 'Retry' }).click();
  await expect(drawer).toContainText('Blenheim is a village');
});

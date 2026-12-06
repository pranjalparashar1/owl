import { expect, test } from '@playwright/test';
import { ATLAS_PAGES, currentPage, importAtlas, openAtlas, showReaderBars } from './helpers';

test('imports a PDF, reopens it and remembers the page', { tag: '@smoke' }, async ({ page }) => {
  await importAtlas(page);
  await expect(page.getByText('Not started')).toBeVisible();
  await openAtlas(page);
  await expect(page.locator('footer')).toContainText(`Page 1 of ${ATLAS_PAGES}`);

  // turn pages one at a time, as a reader would
  for (let n = 2; n <= 5; n++) {
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => currentPage(page)).toBe(n);
  }
  await page.waitForTimeout(800); // progress is saved after a short debounce

  await showReaderBars(page);
  await page.getByRole('button', { name: 'Back to Library' }).click();
  await expect(page.getByText(/% read/)).toBeVisible();

  await page.reload();
  await openAtlas(page);
  await expect.poll(() => currentPage(page)).toBe(5);
});

test('rejects files that are not PDFs or EPUBs', async ({ page }) => {
  await page.goto('/');
  // 2.7.5.2: Import asks PDF or EPUB; each opens a picker for that kind only
  await page.locator('[data-part="Import button"]').first().click();
  await expect(page.getByRole('menuitem')).toHaveText(['PDF', 'EPUB']);
  await expect(page.locator('#import-pdf')).toHaveAttribute('accept', '.pdf,application/pdf');
  await expect(page.locator('#import-epub')).toHaveAttribute('accept', '.epub,application/epub+zip');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'EPUB' }).click();
  expect((await chooser).isMultiple()).toBe(true);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByRole('alert')).toContainText("isn't a PDF or EPUB");
});

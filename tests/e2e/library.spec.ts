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
  await expect(page.locator('input[type=file]').first()).toHaveAttribute(
    'accept',
    '.pdf,application/pdf,.epub,application/epub+zip',
  );
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByRole('alert')).toContainText("isn't a PDF or EPUB");
});

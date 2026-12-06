import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.7.5.2: EPUBs as older and converted books write them. Fixtures: fixtures/make-quirks-epub.py. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function open(page: Page, file: string, title: string, input = 'input[type=file]') {
  await page.goto('/');
  await page.locator(input).first().setInputFiles(path.join(FIX, file));
  await expect(page.getByText(title).first()).toBeVisible();
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await page.waitForFunction(() => document.querySelector('.sp-flow') && !document.querySelector('.sp-view[data-busy]'));
}
test('an older EPUB: its encoding, a percent-encoded file, lists and fallbacks', async ({ page }) => {
  await open(page, 'quirks.epub', 'Quirks');
  // the contents (NCX) reaches the chapter stored as "Chapter%202.xhtml"
  await page.locator('[data-part="Chapter title"]').click();
  await page.getByText('The Lamps', { exact: true }).last().click();
  await expect(page.locator('.sp-h', { hasText: 'The Lamps' })).toBeInViewport();
  const text = await page.evaluate(() =>
    [...document.querySelectorAll('.sp-flow')]
      .map((f) => f.textContent)
      .join('\n')
      .replace(/\u00ad/g, ''),
  );
  // Windows-1252 read as Windows-1252, not UTF-8
  expect(text).toContain('“old” café');
  expect(text).not.toContain('�');
  // numbered from start="3" (an <li><p> keeps its number on its line), then lower-alpha
  expect(text).toContain('3. Sweep the floor.');
  expect(text).toContain('4. Light the lamps.');
  expect(text).toContain('b. Second thing.');
  // no canvas fallback, the switch's default only, SVG lines apart
  expect(text).not.toContain('does not support canvas');
  expect(text).not.toContain('Math markup');
  expect(text).toContain('The formula, in words.');
  expect(text).toContain('Last train at midnight');
});

test('an Arabic EPUB reads right to left', async ({ page }) => {
  await open(page, 'rtl.epub', 'كتاب');
  const p = page.locator('.sp-flow[data-dir="rtl"] p.sp-p').first();
  await expect(p).toBeVisible();
  expect(await p.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
});

test('a ZIP64 EPUB, an EPUB folder zipped on the way, and a browser without deflate-raw', async ({ page }) => {
  // Java and .NET zippers write ZIP64 even for small books
  await open(page, 'zip64.epub', 'Quirks');
  await expect(page.locator('.sp-flow').first()).toContainText('Contents');
  // Apple Books keeps an EPUB as a folder; it arrives as "Quirks.epub.zip", everything under "Quirks.epub/"
  await page.evaluate(() => indexedDB.databases().then((d) => d.forEach((x) => x.name && indexedDB.deleteDatabase(x.name))));
  await open(page, 'Quirks.epub.zip', 'Quirks', '#import-epub');
  await expect(page.locator('.sp-flow').first()).toContainText('Contents');
});

test('EPUBs open where the browser has no DecompressionStream (iOS before 16.4)', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { DecompressionStream?: unknown }).DecompressionStream;
  });
  await open(page, 'quirks.epub', 'Quirks');
  await expect(page.locator('.sp-flow').first()).toContainText('Contents');
});

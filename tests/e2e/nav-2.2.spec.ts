import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importAtlas, openAtlas, openSettings, showReaderBars } from './helpers';

/** 2.2 navigation: Spread's page shuttle on the folio; Classic's scrubber switch and Open in browser. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function openInSpread(page: Page, file: string) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, file));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
  // the reader bars open with the book and cover the folio: a tap in the middle hides them
  await page.mouse.click(195, 420);
  await page.waitForTimeout(500);
}
const screenNo = (page: Page) =>
  page.evaluate(() => (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread.screen.current);

test(
  'holding the folio and dragging up riffles forward; down goes back; no text is selected',
  { tag: '@smoke' },
  async ({ page }) => {
    await openInSpread(page, 'novel.pdf');
    const grip = await page.locator('.sp-grip').boundingBox();
    expect(grip!.width).toBeGreaterThanOrEqual(44);
    expect(grip!.height).toBeGreaterThanOrEqual(44);
    const x = grip!.x + grip!.width / 2;
    const y = grip!.y + grip!.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(400); // the hold catches
    await expect(page.locator('.sp-shuttle')).toHaveAttribute('data-on', '');
    await page.mouse.move(x, y - 90, { steps: 6 });
    await page.waitForTimeout(1500);
    const mid = await screenNo(page);
    expect(mid).toBeGreaterThanOrEqual(3);
    await page.mouse.up();
    await page.waitForTimeout(500);
    await expect(page.locator('.sp-shuttle')).not.toHaveAttribute('data-on', '');
    const landed = await screenNo(page);
    expect(landed).toBeGreaterThanOrEqual(mid);
    // landed on a whole page
    const tx = await page.evaluate(() => getComputedStyle(document.querySelector('.sp-track')!).transform);
    const offset = -Number(tx.split(',')[4]);
    expect(Math.abs(offset / 390 - landed)).toBeLessThan(0.01);
    expect(await page.evaluate(() => getSelection()?.toString() ?? '')).toBe('');

    // back down, past the origin
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(400);
    await page.mouse.move(x, y + 60, { steps: 6 });
    await page.waitForTimeout(1200);
    await page.mouse.up();
    await page.waitForTimeout(500);
    expect(await screenNo(page)).toBeLessThan(landed);
  },
);

test('a quick tap on the folio still turns the page forward', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  const grip = (await page.locator('.sp-grip').boundingBox())!;
  await page.mouse.click(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.waitForTimeout(450);
  expect(await screenNo(page)).toBe(1);
});

test('Classic: the scrubber switch hides the scrubber and shows the native scroll indicator', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await showReaderBars(page);
  await expect(page.locator('[data-part="Scrubber"]')).toHaveCount(1);
  await openSettings(page);
  const sw = page.getByRole('switch', { name: 'Scrubber' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Open in browser' })).toBeVisible();
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.pdf-scroller.pdf-native')).toHaveCount(1);
  await expect(page.locator('[data-part="Scrubber"]')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('owl.settings.v1')!).scrubber)).toBe(false);
});

test('holding the folio and dragging left riffles forward too', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  const g = (await page.locator('.sp-grip').boundingBox())!;
  const x = g.x + g.width / 2;
  const y = g.y + g.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(400);
  await page.mouse.move(x - 90, y, { steps: 6 });
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await page.waitForTimeout(500);
  expect(await screenNo(page)).toBeGreaterThanOrEqual(2);
});

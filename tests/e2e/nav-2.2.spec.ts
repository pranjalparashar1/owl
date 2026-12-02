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
  'holding the folio opens the book; pages are tied to the finger; the back chip returns',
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
    await expect(page.locator('.sp-view')).toHaveAttribute('data-book', '');
    await expect(page.locator('.sp-shuttle')).toHaveAttribute('data-on', '');
    // 2.2.4: up does nothing; 64 px left = 4 pages
    await page.mouse.move(x, y - 120, { steps: 8 });
    await page.waitForTimeout(300);
    expect(await screenNo(page)).toBe(0);
    await page.mouse.move(x - 64, y - 120, { steps: 8 });
    await page.waitForTimeout(300);
    expect(await screenNo(page)).toBe(4);
    // back home: back to the page the hold began on
    await page.mouse.move(x, y, { steps: 8 });
    await page.waitForTimeout(300);
    expect(await screenNo(page)).toBe(0);
    // out again and let go: the reader stays there, a normal page again
    await page.mouse.move(x - 70, y, { steps: 8 });
    await page.waitForTimeout(300);
    const landed = await screenNo(page);
    expect(landed).toBeGreaterThanOrEqual(3);
    await page.mouse.up();
    await page.waitForTimeout(500);
    await expect(page.locator('.sp-view')).not.toHaveAttribute('data-book', '');
    expect(await screenNo(page)).toBe(landed);
    const tx = await page.evaluate(() => getComputedStyle(document.querySelector('.sp-track')!).transform);
    expect(Math.abs(-Number(tx.split(',')[4]) / 390 - landed)).toBeLessThan(0.01);
    expect(await page.evaluate(() => getSelection()?.toString() ?? '')).toBe('');
    // the back chip goes back to where the hold began
    await page.locator('[data-part="Back chip"]').click();
    await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
    await page.waitForTimeout(400);
    expect(await screenNo(page)).toBe(0);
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

test('Spread: its own scrubber switch hides the scrubber, and Classic keeps its choice (2.2.9.13)', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  await page.mouse.click(195, 420); // the reader bars back
  await page.waitForTimeout(500);
  await expect(page.locator('[data-part="Scrubber"]')).toHaveCount(1);
  await openSettings(page);
  const sw = page.getByRole('switch', { name: 'Scrubber' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Open in browser' })).toHaveCount(0);
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('[data-part="Scrubber"]')).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('owl.settings.v1')!));
  expect(saved.spreadScrubber).toBe(false);
  expect(saved.scrubber).toBe(true);
});

test('dragging left riffles forward, right goes back (2.2.4: left and right only)', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  // start a few pages in, so there is room to go back
  for (let i = 0; i < 6; i++) {
    await page.mouse.click(360, 420);
    await page.waitForTimeout(420);
  }
  const g = (await page.locator('.sp-grip').boundingBox())!;
  const x = g.x + g.width / 2;
  const y = g.y + g.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(400);
  await page.mouse.move(x - 96, y, { steps: 8 });
  await page.waitForTimeout(300);
  expect(await screenNo(page)).toBe(12);
  await page.mouse.move(x + 20, y - 40, { steps: 8 }); // right goes back; the up part does nothing
  await page.waitForTimeout(300);
  expect(await screenNo(page)).toBeLessThan(6);
  await page.mouse.up();
});

test('pages laid out during a riffle are measured at full size (2.2.7)', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  const g = (await page.locator('.sp-grip').boundingBox())!;
  const x = g.x + g.width / 2;
  const y = g.y + g.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(400);
  // slowly to the book's end, so the sections ahead are laid out while the book is drawn back (scale 0.9)
  for (let i = 1; i <= 40; i++) {
    await page.mouse.move(x - i * 6, y);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(800);
  await page.mouse.up();
  await page.waitForTimeout(800);
  // each section needs as many pages as it was given: measured shrunk, its text took 10% fewer, so it
  // was given too few pages and the words past them were lost or drawn over the next section's
  const short = await page.evaluate(() => {
    type S = { first: number; screens: number; last: boolean; flow: HTMLElement | null };
    const w = window as unknown as { __owlSpread: { chain: { current: S[] } } };
    const out: string[] = [];
    for (const s of w.__owlSpread.chain.current) {
      if (!s.flow) continue;
      const h = s.flow.getBoundingClientRect();
      const end = s.flow.querySelector('.sp-end')?.previousElementSibling;
      const rs = [...(end?.getClientRects() ?? [])].filter((r) => r.width > 0);
      const n = rs.length ? Math.floor((rs[rs.length - 1].left - h.left + 1) / 390) + 1 : 1;
      if (n < s.screens || (s.last && n !== s.screens)) out.push(`section at ${s.first}: ${s.screens} pages, text needs ${n}`);
    }
    return out;
  });
  expect(
    await page.evaluate(() =>
      (window as unknown as { __owlSpread: { chain: { current: { last: boolean }[] } } }).__owlSpread.chain.current.some(
        (s) => s.last,
      ),
    ),
  ).toBe(true);
  expect(short).toEqual([]);
});

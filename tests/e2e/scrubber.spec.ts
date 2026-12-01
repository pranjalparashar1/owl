import { expect, test } from '@playwright/test';
import {
  currentPage,
  dragScrubber,
  importAtlas,
  importChronicle,
  openAtlas,
  openChronicle,
  scrubTo,
  showReaderBars,
} from './helpers';

test('dragging the scrubber shows live previews and lands on the previewed page', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await showReaderBars(page);

  const drag = await dragScrubber(page, 200);
  const card = page.locator('.scrub-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Page 200 of 300');
  await expect(page.locator('.scrub-card-page img')).toBeAttached();
  await expect(page.locator('.scrub-card-page')).toHaveAttribute('data-page', '200');
  expect(drag.previewed.size).toBeGreaterThanOrEqual(6);
  // the book stays put while dragging: page 1 is still rendered, page 200 isn't yet
  await expect(page.locator('.pdf-page[data-page="1"] .pdf-canvas')).toBeAttached();
  await expect(page.locator('.pdf-page[data-page="200"] .pdf-canvas')).toHaveCount(0);

  await drag.release();
  await expect(card).toBeHidden();
  await expect.poll(() => currentPage(page)).toBe(200);
  await expect(page.locator('.pdf-page[data-page="200"] .pdf-canvas')).toBeAttached();
});

test('a scrub card left open by a tap closes when the reader bars hide (2.0.7)', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await showReaderBars(page);

  // a scrub left open (2.0.7: iOS moved the old range input after touchend; now a key held down)
  await page.locator('.scrubber').dispatchEvent('keydown', { key: 'PageUp' });
  const card = page.locator('.scrub-card');
  await expect(card).toBeVisible();

  const tapPage = () =>
    page.evaluate(() => {
      const s = document.querySelector('.pdf-scroller')!;
      const r = s.getBoundingClientRect();
      s.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    });
  await tapPage();
  await expect(page.locator('footer[aria-hidden="true"]')).toHaveCount(1);
  await showReaderBars(page);
  await expect(card).toBeHidden();
  expect(await currentPage(page)).toBe(1); // dropping the card doesn't turn the page
});

test('fine scrub: sliding the finger up slows the knob (2.1.3.3)', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await showReaderBars(page);
  const box = (await page.locator('.scrubber').boundingBox())!;
  const y = box.y + box.height / 2;
  const value = async () => Number(await page.locator('.scrubber').getAttribute('aria-valuenow'));
  await page.mouse.move(box.x + 12, y);
  await page.mouse.down();
  // 200 px up: fine, about a page per 10 px on a 300 page book
  await page.mouse.move(box.x + 12, y - 200);
  await page.mouse.move(box.x + 62, y - 200, { steps: 5 });
  const fine = await value();
  expect(fine).toBeGreaterThan(2);
  expect(fine).toBeLessThan(10);
  await expect(page.locator('.scrub-speed')).toHaveText('Fine');
  // back on the bar: full speed, about a page per px
  await page.mouse.move(box.x + 62, y);
  await page.mouse.move(box.x + 112, y, { steps: 5 });
  expect((await value()) - fine).toBeGreaterThan(30);
  await expect(page.locator('.scrub-speed')).toHaveCount(0);
  await page.mouse.up();
});

test('a jump leaves a back chip that returns to the exact spot, and a page turn clears it (2.1.3.3)', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await showReaderBars(page);
  await scrubTo(page, 200);
  await expect.poll(() => currentPage(page)).toBe(200);
  const chip = page.getByRole('button', { name: 'Back to page 1' });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect.poll(() => currentPage(page)).toBe(1);
  await expect(chip).toHaveCount(0);

  await page.waitForTimeout(500);
  await showReaderBars(page);
  await scrubTo(page, 100);
  await expect.poll(() => currentPage(page)).toBe(100);
  await expect(page.getByRole('button', { name: 'Back to page 1' })).toBeVisible();
  await page.waitForTimeout(400);
  // read on: the next page clears it
  await page.evaluate(() => {
    const s = document.querySelector('.pdf-scroller')!;
    s.scrollBy({ top: s.clientHeight * 1.2, behavior: 'instant' });
  });
  await expect.poll(() => currentPage(page)).toBeGreaterThan(100);
  await expect(page.getByRole('button', { name: /^Back to page/ })).toHaveCount(0);
});

test('chapters are bands on the scrubber and the scrub card names the chapter (2.1.3.3, 2.1.3.9)', async ({ page }) => {
  await importChronicle(page);
  await openChronicle(page);
  await showReaderBars(page);
  await expect(page.locator('.scrubber-chapters')).toBeAttached();
  await expect(page.locator('.scrubber-tick')).toHaveCount(0); // no notches: the line never looks broken
  await page.locator('.scrubber').dispatchEvent('keydown', { key: 'ArrowRight' });
  await page.locator('.scrubber').dispatchEvent('keydown', { key: 'ArrowRight' });
  await expect(page.locator('.scrub-card')).toContainText('Chapter Two: The Defect');
});

test('chapter bands show only while dragging; the bars never select text (2.1.3.5)', async ({ page }) => {
  await importChronicle(page);
  await openChronicle(page);
  await showReaderBars(page);
  const tick = page.locator('.scrubber-chapters');
  await expect(tick).toHaveCSS('opacity', '0');
  const box = (await page.locator('.scrubber').boundingBox())!;
  await page.mouse.move(box.x + 9, box.y + 16);
  await page.mouse.down();
  await expect(tick).toHaveCSS('opacity', '1');
  // two owl colours, alternating by chapter
  expect(await tick.evaluate((el) => getComputedStyle(el).backgroundImage)).toMatch(/linear-gradient/);
  await page.mouse.up();
  await expect(tick).toHaveCSS('opacity', '0');
  // a long press on the bottom bar once selected "Page 1 of 12" and opened Look up
  await expect(page.locator('footer')).toHaveCSS('user-select', 'none');
  await expect(page.locator('.scrubber-knob')).toHaveCSS('width', '18px');
});

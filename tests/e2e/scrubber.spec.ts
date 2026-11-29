import { expect, test } from '@playwright/test';
import { currentPage, dragScrubber, importAtlas, openAtlas, showReaderBars } from './helpers';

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

  // iOS: a tap on the track moves the scrubber after touchend, so nothing closes the card
  await page.locator('input.scrubber').evaluate((el: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '120');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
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

import { expect, test, type Page } from '@playwright/test';
import { closeSettings, currentPage, importAtlas, openAtlas, openSettings, showReaderBars } from './helpers';

/** Page under the reading line and how far into it (0..1), measured from the DOM. */
const position = (page: Page) =>
  page.evaluate(() => {
    const sc = document.querySelector('.pdf-scroller')!;
    const r = sc.getBoundingClientRect();
    const probe = r.top + sc.clientHeight * 0.3;
    const el = [...document.querySelectorAll<HTMLElement>('.pdf-page')].find((p) => {
      const b = p.getBoundingClientRect();
      return b.top <= probe && b.bottom + 10 > probe;
    })!;
    const b = el.getBoundingClientRect();
    return { page: Number(el.dataset.page), frac: Math.round(((r.top - b.top) / b.height) * 100) / 100 };
  });

async function goTo(page: Page, n: number) {
  await showReaderBars(page);
  await page.locator('input.scrubber').fill(String(n));
  await page.locator('input.scrubber').dispatchEvent('pointerup');
  await expect.poll(() => currentPage(page)).toBe(n);
}

test('rotation keeps the reading position', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await goTo(page, 40);
  await page.evaluate(() => document.querySelector('.pdf-scroller')!.scrollBy(0, 200));
  await page.waitForTimeout(500);
  const before = await position(page);
  expect(before.page).toBe(40);

  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(700);
  expect((await position(page)).page).toBe(40);
  await page.setViewportSize({ width: 390, height: 664 });
  await page.waitForTimeout(700);
  const back = await position(page);
  expect(back.page).toBe(40);
  expect(Math.abs(back.frac - before.frac)).toBeLessThan(0.03);
});

test('taps never move the page; arrow keys move one page, zoomed in most of a screen', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  const tap = (x: number) =>
    page.evaluate((fx) => {
      const s = document.querySelector('.pdf-scroller')!;
      const r = s.getBoundingClientRect();
      s.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width * fx, clientY: r.top + r.height / 2 }));
    }, x);
  const scrollTop = () => page.evaluate(() => document.querySelector('.pdf-scroller')!.scrollTop);
  const start = await scrollTop();
  await tap(0.92);
  await tap(0.08);
  await page.waitForTimeout(500);
  expect(await scrollTop()).toBe(start);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => currentPage(page)).toBe(2);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => currentPage(page)).toBe(1);

  const panel = await openSettings(page);
  await panel.getByRole('button', { name: 'Zoom in' }).click();
  await closeSettings(page);
  await page.waitForTimeout(400);
  const top = () => page.evaluate(() => document.querySelector('.pdf-scroller')!.scrollTop);
  const before = await top();
  const h = await page.evaluate(() => document.querySelector('.pdf-scroller')!.clientHeight);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => Math.round((await top()) - before)).toBe(Math.round(h * 0.85));
});

test('the reader keeps a constant number of page boxes', { tag: '@smoke' }, async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await goTo(page, 250);
  expect(await page.locator('.pdf-page').count()).toBeLessThanOrEqual(22);
});

test('zoom shows a live percentage from the default and resets to it', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  const panel = await openSettings(page);
  const value = panel.getByRole('button', { name: /Default zoom/ });
  await expect(value).toHaveText('100%');
  await panel.getByRole('button', { name: 'Zoom in' }).click();
  await expect(value).toHaveText('125%');
  await value.click();
  await expect(value).toHaveText('100%');
});

test('dark and sepia are baked into the page, not a CSS filter', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  const panel = await openSettings(page);
  await panel.getByRole('radio', { name: 'Dark' }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('.pdf-page[data-page="1"] canvas');
        if (!c) return null;
        const px = ((s: HTMLCanvasElement) => {
          const k = document.createElement('canvas');
          k.width = s.width;
          k.height = s.height;
          const x = k.getContext('2d', { willReadFrequently: true })!;
          x.drawImage(s, 0, 0);
          return x;
        })(c).getImageData(Math.floor(c.width * 0.9), Math.floor(c.height * 0.9), 1, 1).data;
        return { filter: getComputedStyle(c).filter, r: px[0] };
      }),
    )
    .toEqual({ filter: 'none', r: 31 });
});

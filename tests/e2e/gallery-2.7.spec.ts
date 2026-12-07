import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATLAS, CHRONICLE } from './helpers';

/** 2.7.4: a wall hung at rest (out of sight, not painted) is still in the page; this is the one in use */
const OPEN_WALL = ".gallery:not([data-standby='rest'])";

/** 2.7: Storage back, library views, and Spread's gallery (pinch the page closed). */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function openInSpread(page: Page, file: string) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(file);
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
}

/** Two fingers from `from` px apart to `to`, centred, in `steps` moves (Chromium's touch input). */
async function pinch(page: Page, from: number, to: number, steps = 12) {
  const cdp = await page.context().newCDPSession(page);
  const at = (d: number) => [
    { x: 196 - d / 2, y: 420, id: 0 },
    { x: 196 + d / 2, y: 420, id: 1 },
  ];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(from + ((to - from) * i) / steps) });
    await page.waitForTimeout(20);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

const folio = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread.screen.current;
    const f = [...document.querySelectorAll<HTMLElement>('.sp-folio')].find((el) => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth;
    });
    return { screen: s, folio: Number(f?.textContent) };
  });

test('pinching the page closed hangs the book on a wall; a tap goes to that page', { tag: '@smoke' }, async ({ page }) => {
  await openInSpread(page, path.join(FIX, 'novel.pdf'));
  for (let i = 0; i < 3; i++) {
    await page.mouse.click(360, 420);
    await page.waitForTimeout(420);
  }
  const before = await folio(page);

  // a small, slow pinch springs back
  await pinch(page, 240, 210, 20);
  await page.waitForTimeout(500);
  await expect(page.locator(OPEN_WALL)).toHaveCount(0);
  await expect(page.locator('.sp-view[data-pinch]')).toHaveCount(0);
  expect(await page.locator('.sp-book').evaluate((el) => el.style.transform)).toBe('');

  await pinch(page, 240, 90);
  const gallery = page.getByRole('dialog', { name: /^Gallery/ });
  await expect(gallery).toBeVisible();
  // every page hangs there, the one being read marked
  const current = gallery.locator('.gallery-piece[aria-current]');
  await expect(current).toHaveAttribute('data-page', String(before.folio));
  await expect(current).toBeInViewport();
  // pictures only near the screen
  await expect(gallery.locator('.gallery-frame img').first()).toBeVisible();
  const total = await gallery.locator('.gallery-piece').count();
  expect(total).toBeGreaterThan(8);

  const target = Math.min(total, before.folio + 8);
  await gallery.locator(`.gallery-piece[data-page="${target}"]`).click();
  await expect(page.locator(OPEN_WALL)).toHaveCount(0);
  await expect.poll(async () => (await folio(page)).folio).toBeGreaterThanOrEqual(target);
  // a jump, like a riffle's: the back chip returns
  await page.getByRole('button', { name: `Back to page ${before.folio}` }).click();
  await expect.poll(async () => (await folio(page)).folio).toBe(before.folio);

  // × goes back to the page you were on
  await pinch(page, 240, 90);
  await expect(page.locator('.gallery')).toBeVisible();
  await page
    .getByRole('button', { name: `Back to page ${before.folio}` })
    .first()
    .click();
  await expect(page.locator(OPEN_WALL)).toHaveCount(0);
  expect((await folio(page)).folio).toBe(before.folio);
});

test('an EPUB hangs its pages as text, its chapters named', async ({ page }) => {
  await openInSpread(page, path.join(FIX, 'lantern.epub'));
  await pinch(page, 240, 90);
  const gallery = page.getByRole('dialog', { name: /^Gallery/ });
  await expect(gallery).toBeVisible();
  await expect(gallery.locator('.gallery-piece[data-mark]').first()).toBeVisible();
  await expect(gallery.locator('.gallery-mini', { hasText: /\w{3,}/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator(OPEN_WALL)).toHaveCount(0);
});

test('the library view is chosen in Settings and kept; Storage shows the books by size', async ({ page }) => {
  await page.goto('/');
  for (const f of [ATLAS, CHRONICLE]) {
    await page.locator('input[type=file]').first().setInputFiles(f);
    await expect(page.getByRole('status')).toHaveCount(0);
  }
  await expect(page.getByRole('button', { name: /^Open / })).toHaveCount(2);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('radio', { name: 'Shelf' }).click();
  await expect(page.locator('.shelf-ledge')).toHaveCount(1);
  await page.getByRole('radio', { name: 'List' }).click();
  await expect(page.locator('[data-view="list"] li')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('[data-view="list"] li')).toHaveCount(2);
  await page.getByRole('button', { name: 'Open Sample Atlas' }).waitFor();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Storage' }).click();
  const sheet = page.getByRole('dialog', { name: 'Storage' });
  await expect(sheet).toBeVisible();
  const rows = sheet.getByRole('list', { name: 'Books by size' }).locator('li');
  await expect(rows).toHaveCount(2);
  // biggest first: the 300-page atlas is larger than the 12-page chronicle
  await expect(rows.first()).toContainText('Sample Atlas');
  await expect(sheet.locator('[data-storage-total]')).toHaveText(/\d+(\.\d)? (KB|MB)/);
  await sheet.getByRole('button', { name: 'Close storage' }).click();
  await expect(sheet).toHaveCount(0);
});

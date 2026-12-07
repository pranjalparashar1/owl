import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2.7.6 (pranjal): less blank wall (one grid through the book, a chapter named on its first page's
 * plaque), a scroll indicator that can be dragged, and the chapter menu in the gallery's head: a
 * pick glides the wall there and stays in the gallery.
 */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const OPEN_WALL = ".gallery:not([data-standby='rest'])";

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

type Cdp = Awaited<ReturnType<ReturnType<Page['context']>['newCDPSession']>>;
type Pt = { x: number; y: number };
const touch = (cdp: Cdp, type: 'touchStart' | 'touchMove' | 'touchEnd', pts: Pt[]) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, id) => ({ ...p, id })) });

async function openGallery(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await touch(cdp, 'touchStart', [
    { x: 76, y: 420 },
    { x: 316, y: 420 },
  ]);
  for (let i = 1; i <= 12; i++) {
    const d = 240 - (150 * i) / 12;
    await touch(cdp, 'touchMove', [
      { x: 196 - d / 2, y: 420 },
      { x: 196 + d / 2, y: 420 },
    ]);
    await page.waitForTimeout(24);
  }
  await touch(cdp, 'touchEnd', []);
  const wall = page.locator(OPEN_WALL);
  await expect(wall).toBeVisible();
  await expect(wall.locator('.gallery-frame[data-away]')).toHaveCount(0);
  return { wall, cdp };
}

test('one grid through the book; the chapter menu glides the wall there and stays', { tag: '@smoke' }, async ({ page }) => {
  await openInSpread(page, path.join(FIX, 'chronicle.pdf'));
  const { wall } = await openGallery(page);
  // no room breaks: every page in one grid, a chapter's first page named on its plaque
  await expect(wall.locator('.gallery-hang')).toHaveCount(1);
  await expect(wall.locator('.gallery-piece')).toHaveCount(12);
  await expect(wall.locator('.gallery-piece[data-mark] .gallery-plaque').first()).toHaveText(/^Chapter \w+$/);
  // rows pack: the second piece sits beside the first, not under a title on its own row
  const [a, b] = await wall
    .locator('.gallery-piece')
    .evaluateAll((els) => els.slice(0, 2).map((e) => e.getBoundingClientRect().top));
  expect(Math.abs(a - b)).toBeLessThan(1);

  const head = wall.locator('[data-part="Gallery title"]');
  await expect(head).toHaveText(/Chapter One/);
  await head.click();
  const items = page.getByRole('menuitem');
  await expect(items).toHaveCount(4);
  const last = items.last();
  const want = Number((await last.locator('span').last().textContent())!.trim());
  await last.click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  // still in the gallery, scrolled so the chapter's first page is in the top row, and the head says so
  await expect(wall).toBeVisible();
  await expect
    .poll(() =>
      wall.evaluate((el, n) => {
        const piece = el.querySelector<HTMLElement>(`.gallery-piece[data-page="${n}"]`)!;
        const head = el.querySelector('.gallery-head')!.getBoundingClientRect().bottom;
        const max = el.scrollHeight - el.clientHeight;
        const top = piece.getBoundingClientRect().top;
        return el.scrollTop >= max - 1 || Math.abs(top - head) < 30;
      }, want),
    )
    .toBe(true);
  await expect(head).toHaveText(/Epilogue/);
});

test('the scroll indicator shows as the wall moves and drags it through the book', async ({ page }) => {
  await openInSpread(page, path.join(FIX, 'atlas.pdf'));
  const { wall, cdp } = await openGallery(page);
  // no outline: the head is the book's title, no menu
  await expect(wall.locator('[data-part="Gallery title"]')).toHaveCount(0);
  const bar = wall.locator('.gallery-bar');
  await wall.evaluate((el) => el.scrollBy(0, 400));
  await expect(bar).toHaveAttribute('data-on', '');
  // held and dragged to the bottom of its track: the last pages
  const r = (await wall.locator('.gallery-bar-thumb').boundingBox())!;
  const x = r.x + r.width - 6;
  const y = r.y + 10;
  await touch(cdp, 'touchStart', [{ x, y }]);
  for (let i = 1; i <= 12; i++) {
    await touch(cdp, 'touchMove', [{ x, y: y + 60 * i }]);
    await page.waitForTimeout(20);
  }
  await expect(bar).toHaveAttribute('data-held', '');
  await touch(cdp, 'touchEnd', [{ x, y: y + 720 }]);
  const end = await wall.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  expect(end).toBeLessThan(2);
  await expect(wall.locator('.gallery-piece[data-page="300"]')).toBeInViewport();
  // and it fades once the wall rests
  await expect(bar).not.toHaveAttribute('data-on', '', { timeout: 4000 });
  await cdp.detach();
});

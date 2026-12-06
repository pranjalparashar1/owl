import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.7.5: the gallery's deep wall, one flat colour (2.7.5.1: no gradient, no Chapter scrub). */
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

async function touches(
  page: Page,
  cdp: Cdp,
  steps: Array<{ type: 'touchStart' | 'touchMove' | 'touchEnd'; pts: Array<{ x: number; y: number }> }>,
) {
  for (const s of steps) {
    await cdp.send('Input.dispatchTouchEvent', { type: s.type, touchPoints: s.pts.map((p, id) => ({ ...p, id })) });
    await page.waitForTimeout(24);
  }
}

const pinchClosed = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);
  await touches(page, cdp, [
    {
      type: 'touchStart',
      pts: [
        { x: 76, y: 420 },
        { x: 316, y: 420 },
      ],
    },
    ...Array.from({ length: 12 }, (_, i) => {
      const d = 240 - (150 * (i + 1)) / 12;
      return {
        type: 'touchMove' as const,
        pts: [
          { x: 196 - d / 2, y: 420 },
          { x: 196 + d / 2, y: 420 },
        ],
      };
    }),
    { type: 'touchEnd', pts: [] },
  ]);
  await cdp.detach();
};

test('the wall is a deep room, one flat colour', { tag: '@smoke' }, async ({ page }) => {
  await openInSpread(page, path.join(FIX, 'lantern.epub'));
  await pinchClosed(page);
  const wall = page.locator(OPEN_WALL);
  await expect(wall).toBeVisible();
  // Light's walnut wall, its words the warm white, and no gradient on it or its head
  const look = await wall.evaluate((el) => {
    const cs = getComputedStyle(el);
    const head = getComputedStyle(el.querySelector('.gallery-head')!);
    return { bg: cs.backgroundColor, image: cs.backgroundImage, headImage: head.backgroundImage, ink: cs.color };
  });
  expect(look).toEqual({ bg: 'rgb(42, 32, 23)', image: 'none', headImage: 'none', ink: 'rgb(243, 237, 227)' });
  await expect(wall.locator('.gallery-rail')).toHaveCount(0);
  // once the page has landed in its frame, Escape goes back
  await expect(wall.locator('.gallery-mini', { hasText: /\w{3,}/ }).first()).toBeVisible();
  await expect(wall.locator('.gallery-frame[data-away]')).toHaveCount(0);
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await expect(page.locator(OPEN_WALL)).toHaveCount(0);
});

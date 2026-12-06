import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.7.5: the gallery's deep wall, and Chapter scrub (the rail down its right edge). */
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

test('the wall is a deep room, and its rail flies through the chapters', { tag: '@smoke' }, async ({ page }) => {
  await openInSpread(page, path.join(FIX, 'lantern.epub'));
  await pinchClosed(page);
  const wall = page.locator(OPEN_WALL);
  await expect(wall).toBeVisible();
  // Light's walnut wall, its words the warm white
  const look = await wall.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, ink: cs.color };
  });
  expect(look.bg).toBe('rgb(42, 32, 23)');
  expect(look.ink).toBe('rgb(243, 237, 227)');

  const rail = wall.locator('.gallery-rail');
  // out of sight and reach until the wall scrolls
  await expect(rail).not.toHaveAttribute('data-on');
  const rooms = await wall.locator('.gallery-room').count();
  expect(rooms).toBeGreaterThan(1);
  // (once the page has landed in its frame)
  await expect
    .poll(async () => {
      await wall.evaluate((el) => el.scrollBy(0, 20));
      return rail.getAttribute('data-on');
    })
    .toBe('');
  await expect(rail.locator('.gallery-rail-mark')).toHaveCount(rooms - 1);

  const box = (await rail.boundingBox())!;
  const x = box.x + box.width / 2;
  const before = await wall.evaluate((el) => el.scrollTop);
  const cdp = await page.context().newCDPSession(page);
  await touches(page, cdp, [
    { type: 'touchStart', pts: [{ x, y: box.y + 10 }] },
    ...Array.from({ length: 10 }, (_, i) => ({
      type: 'touchMove' as const,
      pts: [{ x, y: box.y + 10 + ((box.height - 20) * (i + 1)) / 10 }],
    })),
  ]);
  // held: the card names the chapter and page in the middle of the screen; the wall is at its foot
  await expect(rail).toHaveAttribute('data-held', '');
  const card = rail.locator('.gallery-card');
  await expect(card).toBeVisible();
  await expect(card.locator('.gallery-card-n')).toHaveText(/^p\. \d+$/);
  const last = await wall.locator('.gallery-room-title').last().textContent();
  await expect(card.locator('.gallery-card-t')).toHaveText(last!.trim());
  const after = await wall.evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
  expect(after.top).toBeGreaterThan(before);
  expect(after.top).toBeGreaterThanOrEqual(after.max - 2);

  await touches(page, cdp, [{ type: 'touchEnd', pts: [] }]);
  await cdp.detach();
  await expect(rail).not.toHaveAttribute('data-held');
  // pictures come back once it lets go: the pages now on screen get their text
  await expect(wall.locator('.gallery-piece').last().locator('.gallery-mini')).toBeAttached();
  // and the rail goes once the wall is still
  await expect(rail).not.toHaveAttribute('data-on', '', { timeout: 4000 });

  // a tap on × still goes back
  await page.keyboard.press('Escape');
  await expect(page.locator(OPEN_WALL)).toHaveCount(0);
});

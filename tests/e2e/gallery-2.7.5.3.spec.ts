import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.7.5.3: each theme's gallery is its own room: Light and Sepia light, Dark and Black dark. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const OPEN_WALL = ".gallery:not([data-standby='rest'])";

async function openInSpread(page: Page, file: string, theme: string) {
  await page.addInitScript((t) => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: t, readingMode: 'spread', textSize: 2 }));
  }, theme);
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

const WALLS = {
  light: { bg: 'rgb(235, 229, 220)', ink: 'rgb(28, 25, 23)' },
  sepia: { bg: 'rgb(226, 212, 182)', ink: 'rgb(59, 45, 28)' },
  dark: { bg: 'rgb(34, 32, 32)', ink: 'rgb(243, 237, 227)' },
  black: { bg: 'rgb(0, 0, 0)', ink: 'rgb(243, 237, 227)' },
};

for (const [theme, want] of Object.entries(WALLS)) {
  test(`${theme}: the gallery is ${theme}'s own room`, async ({ page }) => {
    await openInSpread(page, path.join(FIX, 'lantern.epub'), theme);
    await pinchClosed(page);
    const wall = page.locator(OPEN_WALL);
    await expect(wall).toBeVisible();
    const look = await wall.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, ink: cs.color };
    });
    expect(look).toEqual(want);
    // the ring round the page you were on is the theme's own owl colour
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    const ring = await wall
      .locator('.gallery-piece[aria-current] .gallery-frame')
      .first()
      .evaluate((el) => getComputedStyle(el).boxShadow);
    const hex = accent.replace('#', '');
    const rgb = `rgb(${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)})`;
    expect(ring).toContain(rgb);
    if (process.env.OWL_SHOTS) {
      await expect(wall.locator('.gallery-mini', { hasText: /\w{3,}/ }).first()).toBeVisible();
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(process.env.OWL_SHOTS, `gallery-${theme}.png`) });
    }
  });
}

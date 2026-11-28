import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeSettings, importAtlas, importChronicle, openAtlas, openChronicle, openSettings } from './helpers';

const FIGURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'figures.pdf');

/** Every page on screen, and how its detail tile sits: device px per CSS px, and whether its
 * corner lands on a whole device pixel and the tile covers the page's on-screen part. */
const tiles = (page: Page) =>
  page.evaluate(() => {
    const dpr = devicePixelRatio;
    const view = document.querySelector('.pdf-scroller')!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>('.pdf-page')]
      .filter((p) => {
        const r = p.getBoundingClientRect();
        return r.bottom > view.top + 1 && r.top < view.bottom - 1;
      })
      .map((p) => {
        const r = p.getBoundingClientRect();
        const c = p.querySelector<HTMLCanvasElement>('.pdf-detail');
        if (!c) return { page: p.dataset.page, tile: false };
        const t = c.getBoundingClientRect();
        const on = (v: number) => Math.abs(v * dpr - Math.round(v * dpr)) < 0.02;
        return {
          page: p.dataset.page,
          tile: true,
          density: +(c.width / t.width / dpr).toFixed(3),
          aligned: on(t.left) && on(t.top),
          covers:
            t.top <= Math.max(r.top, view.top) + 0.5 &&
            t.bottom >= Math.min(r.bottom, view.bottom) - 0.5 &&
            t.left <= Math.max(r.left, view.left) + 0.5 &&
            t.right >= Math.min(r.right, view.right) - 0.5,
        };
      });
  });

const allSharp = async (page: Page) => {
  const list = await tiles(page);
  return list.length > 0 && list.every((t) => t.tile && t.density === 1 && t.aligned && t.covers);
};

test('once still, every page on screen is drawn at the full device pixel ratio, on whole pixels', async ({ page }) => {
  await importChronicle(page);
  await openChronicle(page);
  await expect.poll(() => allSharp(page)).toBe(true);
  // scroll so two pages share the screen
  await page.locator('.pdf-scroller').evaluate((el) => (el.scrollTop = 520));
  await expect.poll(() => allSharp(page)).toBe(true);
  expect((await tiles(page)).length).toBe(2);
  // the page canvases themselves stay capped (scrolling cost unchanged)
  const ratio = await page
    .locator('.pdf-page[data-page="2"] .pdf-canvas')
    .evaluate((c: HTMLCanvasElement) => c.width / c.getBoundingClientRect().width);
  expect(ratio).toBeLessThanOrEqual(2.01);
  // 1.8.9: the page canvas is the page's exact size (as the tile and the text layer are), not
  // the box floored to whole px, so text doesn't jump when a tile lands on it
  const widths = await page.locator('.pdf-page[data-page="2"]').evaluate((p) => ({
    canvas: p.querySelector('.pdf-canvas')!.getBoundingClientRect().width,
    exact: parseFloat(getComputedStyle(p).getPropertyValue('--total-scale-factor')) * 419.53, // A5 width in pt
  }));
  expect(Math.abs(widths.canvas - widths.exact)).toBeLessThan(0.05);
});

test('after a scroll stops, the screen is drawn sharp after its neighbours but before the pages further ahead', async ({
  page,
}) => {
  await importChronicle(page);
  await openChronicle(page);
  await expect.poll(() => allSharp(page)).toBe(true);
  await page.evaluate(() => {
    const log: string[] = [];
    (window as unknown as { log: string[] }).log = log;
    new MutationObserver((ms) => {
      for (const m of ms)
        for (const n of m.addedNodes)
          if (n instanceof HTMLCanvasElement) log.push(`${n.className}:${(n.parentElement as HTMLElement).dataset.page}`);
    }).observe(document.querySelector('.pdf-track')!, { subtree: true, childList: true });
  });
  await page.locator('.pdf-scroller').evaluate((el) => (el.scrollTop = 6 * 635 + 100));
  await expect.poll(() => allSharp(page)).toBe(true);
  const log = await page.evaluate(() => (window as unknown as { log: string[] }).log);
  const firstTile = log.findIndex((e) => e.startsWith('pdf-detail'));
  const firstAhead = log.findIndex((e) => e === 'pdf-canvas:10' || e === 'pdf-canvas:11');
  expect(firstTile).toBeGreaterThanOrEqual(0);
  // 2.0: pages ahead are drawn in workers during the scroll, so they may land first; what
  // matters is that neither starves the other (1.9.0)
  if (firstAhead >= 0 && !(await page.evaluate(() => 'Worker' in window && 'OffscreenCanvas' in window)))
    expect(firstTile).toBeLessThan(firstAhead);
  await expect(page.locator('.pdf-page[data-page="10"] .pdf-canvas')).toBeAttached();
});

test('a page that leaves the screen frees its tile; zoom redraws the tiles at the new scale', async ({ page }) => {
  await importChronicle(page);
  await openChronicle(page);
  await expect.poll(() => allSharp(page)).toBe(true);
  await page.locator('.pdf-scroller').evaluate((el) => (el.scrollTop = 4 * 635));
  await expect.poll(() => allSharp(page)).toBe(true);
  await expect(page.locator('.pdf-page[data-page="1"] .pdf-detail')).toHaveCount(0);
  const before = await page
    .locator('.pdf-detail')
    .first()
    .evaluate((c) => c.getBoundingClientRect().width);
  const panel = await openSettings(page);
  await panel.getByRole('button', { name: 'Zoom in' }).click();
  await closeSettings(page);
  const width = () => page.locator('.pdf-detail').evaluateAll((cs) => cs[0]?.getBoundingClientRect().width ?? -1);
  await expect.poll(async () => (await allSharp(page)) && (await width()) !== before).toBe(true);
});

test('Black: the tile carries the theme and keeps photos in colour', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(FIGURES);
  await page.getByRole('button', { name: 'Open Figure Sampler' }).click();
  await expect(page.locator('.pdf-page[data-page="1"] .pdf-canvas')).toBeAttached();
  await expect.poll(() => allSharp(page)).toBe(true);
  const panel = await openSettings(page);
  await panel.getByRole('radio', { name: 'Black' }).click();
  await closeSettings(page);
  // A5 page: photo upper sky at (60, 125) pt; page corner near the bottom right
  const at = (fx: number, fy: number) =>
    page.evaluate(
      ([fx, fy]) => {
        const box = document.querySelector<HTMLElement>('.pdf-page[data-page="1"]')!;
        const c = box.querySelector<HTMLCanvasElement>('.pdf-detail');
        if (!c) return null;
        const r = box.getBoundingClientRect();
        const t = c.getBoundingClientRect();
        const x = Math.floor(((r.left + fx * r.width - t.left) / t.width) * c.width);
        const y = Math.floor(((r.top + fy * r.height - t.top) / t.height) * c.height);
        if (x < 0 || y < 0 || x >= c.width || y >= c.height) return null;
        return [
          ...((s: HTMLCanvasElement) => {
            const k = document.createElement('canvas');
            k.width = s.width;
            k.height = s.height;
            const x = k.getContext('2d', { willReadFrequently: true })!;
            x.drawImage(s, 0, 0);
            return x;
          })(c)
            .getImageData(x, y, 1, 1)
            .data.slice(0, 3),
        ];
      },
      [fx, fy],
    );
  await expect.poll(async () => (await at(0.9, 0.6))?.[0] ?? 255).toBe(0);
  const sky = (await at(60 / 420, 125 / 595))!;
  expect(sky[2]).toBeGreaterThan(sky[0] + 60);
});

test('quick scrolls land on drawn pages, not previews: tiles wait for the pages a scroll reaches next', async ({ page }) => {
  await importAtlas(page);
  await openAtlas(page);
  await expect.poll(() => allSharp(page)).toBe(true);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // a reader flicking about a screen at a time, pausing 400 ms between flicks
  let misses = 0;
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(400);
    misses += await page.evaluate(() => {
      const el = document.querySelector('.pdf-scroller')!;
      el.scrollTop += 800;
      const view = el.getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>('.pdf-page')].filter((p) => {
        const r = p.getBoundingClientRect();
        return r.bottom > view.top && r.top < view.bottom && !p.querySelector('.pdf-canvas');
      }).length;
    });
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  // 1.8.9 (tiles first) missed 10+ here: the pages ahead never got a canvas
  expect(misses).toBeLessThanOrEqual(3);
});

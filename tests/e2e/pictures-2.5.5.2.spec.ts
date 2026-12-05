import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2.5.5.1 / 2.5.5.2 (pranjal's page 611): a picture that crosses a PDF page break is drawn on both
 * pages and cut by each page (its edge, or a clip at the text area). Spread joins the two halves into
 * one picture, never a thin strip, and a page of just such a photo isn't taken for a scan.
 * pagebreak.pdf is made by fixtures/make-pagebreak.py. Also: while Settings is open, the page behind
 * takes no touch.
 */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

const settled = (page: Page) =>
  page.waitForFunction(() => document.querySelector('.sp-flow') && !document.querySelector('.sp-view[data-busy]'));

async function open(page: Page, file: string) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'black', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, file));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await settled(page);
}

type Fig = { k: 'fig'; y0: number; y1: number; on?: 1; from?: 1 };
type Flow = { scanned?: boolean; blocks: Array<{ k: string }> };
const flowOf = (page: Page, n: number) =>
  page.evaluate((n) => {
    const s = (window as unknown as { __owlSpread: { flows: { current: Map<number, Flow> } } }).__owlSpread;
    const f = s.flows.current.get(n);
    return f ? { scanned: !!f.scanned, figs: f.blocks.filter((b) => b.k === 'fig') as unknown as Fig[] } : null;
  }, n);

test('a picture across a page break shows once, whole, never as a strip', async ({ page }) => {
  await open(page, 'pagebreak.pdf');
  await expect.poll(async () => (await flowOf(page, 7))?.figs.length ?? 0).toBeGreaterThan(0);
  // the opener's photo A runs on; the next page carries it over, then B, then C runs on
  const p3 = (await flowOf(page, 3))!;
  expect(p3.figs).toHaveLength(1);
  expect(p3.figs[0].on).toBe(1);
  const p4 = (await flowOf(page, 4))!;
  expect(p4.figs.map((f) => [f.from ?? 0, f.on ?? 0])).toEqual([
    [1, 0],
    [0, 0],
    [0, 1],
  ]);
  // D: a page of just the photo, clipped to the text area: a half, not a scan
  const p6 = (await flowOf(page, 6))!;
  expect(p6.scanned).toBe(false);
  expect(p6.figs).toHaveLength(1);
  expect(p6.figs[0].on).toBe(1);
  expect(p6.figs[0].y1).toBeLessThan(0.95); // cut where the clip cuts it, not at the page's foot
  expect((await flowOf(page, 7))!.figs[0].from).toBe(1);

  // on screen: A, C and D each one picture made of two pages' halves, B on its own; none a strip
  const seen = new Map<string, { h: number; parts: number; drawn: boolean }>();
  for (let i = 0; i < 12; i++) {
    const figs = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.sp-track figure.sp-fig:not(.sp-inl)')]
        .filter((f) => {
          const r = f.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth && r.width > 0;
        })
        .map((f) => ({
          key: `${f.dataset.p}.${f.dataset.b}`,
          h: f.getBoundingClientRect().height,
          parts: f.dataset.parts ? f.dataset.parts.split(';').length : 1,
          drawn: !!f.querySelector('canvas'),
        })),
    );
    await page.waitForTimeout(300);
    for (const f of figs) seen.set(f.key, { h: Math.round(f.h), parts: f.parts, drawn: f.drawn || !!seen.get(f.key)?.drawn });
    await page.mouse.click(370, 420);
    await page.waitForTimeout(450);
  }
  const parts = [...seen.entries()].sort().map(([k, v]) => [k.split('.')[0], v.parts]);
  expect(parts).toEqual([
    ['3', 2],
    ['4', 1],
    ['4', 2],
    ['6', 2],
  ]);
  for (const v of seen.values()) expect(v.h).toBeGreaterThan(150);
});

test('the page behind Settings takes no touch while it is open', async ({ page }) => {
  await open(page, 'novel.pdf');
  const reader = page.locator('.reader-shell > div').first();
  await expect(reader).not.toHaveAttribute('inert');
  if (!(await page.locator('header[aria-hidden="false"]').count())) await page.mouse.click(195, 420);
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Reading settings' })).toBeVisible();
  await expect(reader).toHaveAttribute('inert');
  await page.keyboard.press('Escape');
  await expect(reader).not.toHaveAttribute('inert');
});

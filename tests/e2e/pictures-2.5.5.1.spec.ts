import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2.5.5.1 (pranjal's page 611): a picture that crosses a PDF page break is drawn on both pages and
 * cut by each page's edge. Spread shows it once, whole, on the page that holds most of its start,
 * never as a thin strip. pagebreak.pdf is made by fixtures/make-pagebreak.py. Also: while Settings is
 * open, the page behind takes no touch.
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

type Fig = { k: 'fig'; y0: number; y1: number; top?: number; foot?: number };
const figsOf = (page: Page, n: number) =>
  page.evaluate((n) => {
    const s = (window as unknown as { __owlSpread: { flows: { current: Map<number, { blocks: Array<{ k: string }> }> } } })
      .__owlSpread;
    return (s.flows.current.get(n)?.blocks.filter((b) => b.k === 'fig') ?? []) as unknown as Fig[];
  }, n);

test('a picture across a page break shows once, whole, never as a strip', async ({ page }) => {
  await open(page, 'pagebreak.pdf');
  await expect.poll(async () => (await figsOf(page, 5)).length).toBeGreaterThan(0);
  // the opener keeps photo A whole: it runs past the page's foot
  const p3 = await figsOf(page, 3);
  expect(p3).toHaveLength(1);
  expect(p3[0].foot).toBeGreaterThan(1.2);
  // the next page drops A's second cut and C's sliver: only B is left
  const p4 = await figsOf(page, 4);
  expect(p4).toHaveLength(1);
  expect(p4[0].top ?? p4[0].y0).toBeGreaterThan(0.3);
  expect(p4[0].foot).toBeUndefined();
  // C belongs to the page that holds most of it, drawn from above that page's top
  const p5 = await figsOf(page, 5);
  expect(p5).toHaveLength(1);
  expect(p5[0].top).toBeLessThan(0);

  // on screen: three pictures, one per page, none a strip
  const seen = new Map<string, number>();
  for (let i = 0; i < 10; i++) {
    const figs = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.sp-track figure.sp-fig:not(.sp-inl)')]
        .filter((f) => {
          const r = f.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth && r.width > 0;
        })
        .map((f) => ({ p: f.dataset.p!, h: f.getBoundingClientRect().height, drawn: !!f.querySelector('canvas') })),
    );
    for (const f of figs) seen.set(f.p, Math.round(f.h));
    await page.mouse.click(370, 420);
    await page.waitForTimeout(450);
  }
  expect([...seen.keys()].sort()).toEqual(['3', '4', '5']);
  for (const h of seen.values()) expect(h).toBeGreaterThan(150);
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

import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.1.2.4 (pranjal): after the Look up pill showed in Spread, nothing but selecting text worked;
 * and the pill covered words selected near the foot of the screen. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function openNovelInSpread(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 })),
  );
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, 'novel.pdf'));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
}
const screenNo = (page: Page) =>
  page.evaluate(() => (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread.screen.current);

/** Selects the last whole word on screen whose box is lowest (or highest). */
const selectOnScreen = (page: Page, where: 'low' | 'high') =>
  page.evaluate((w) => {
    let best: { node: Text; i: number; len: number; y: number } | null = null;
    for (const p of document.querySelectorAll('.sp-flow p')) {
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
        const re = /[A-Za-z]{4,}/g;
        let m;
        while ((m = re.exec(t.data))) {
          const rg = document.createRange();
          rg.setStart(t, m.index);
          rg.setEnd(t, m.index + m[0].length);
          const r = rg.getClientRects()[0];
          if (!r || r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || r.top < 0) continue;
          if (!best || (w === 'low' ? r.bottom > best.y : r.top < best.y))
            best = { node: t, i: m.index, len: m[0].length, y: w === 'low' ? r.bottom : r.top };
        }
      }
    }
    const rg = document.createRange();
    rg.setStart(best!.node, best!.i);
    rg.setEnd(best!.node, best!.i + best!.len);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(rg);
    document.dispatchEvent(new Event('selectionchange'));
    const r = rg.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
  }, where);

test('a finger whose lift never arrived does not turn every later touch into a pinch', async ({ page }) => {
  await openNovelInSpread(page);
  // iOS's text selection takes a touch over: its pointerdown arrives, its pointerup never does
  await page.evaluate(() =>
    document.querySelector('.sp-view')!.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 77,
        isPrimary: true,
        pointerType: 'touch',
        clientX: 200,
        clientY: 400,
        bubbles: true,
      }),
    ),
  );
  const before = await screenNo(page);
  await page.mouse.click(360, 420);
  await expect.poll(() => screenNo(page)).toBe(before + 1);
});

test('a tap puts a selection away itself, and the next tap turns the page', async ({ page }) => {
  await openNovelInSpread(page);
  await selectOnScreen(page, 'high');
  await expect(page.getByRole('button', { name: /^Look up / })).toBeVisible();
  const before = await screenNo(page);
  // the first tap puts it away (in Chromium the press already collapses it, so it may turn too)
  await page.mouse.click(360, 420);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe('');
  await page.waitForTimeout(500);
  if ((await screenNo(page)) === before) await page.mouse.click(360, 420);
  await expect.poll(() => screenNo(page)).toBe(before + 1);
});

test('the pill goes to the top when the selected words are down where it floats', async ({ page }) => {
  await openNovelInSpread(page);
  const sel = await selectOnScreen(page, 'low');
  const pill = page.getByRole('button', { name: /^Look up / });
  await expect(pill).toBeVisible();
  await page.waitForTimeout(450);
  const box = (await pill.boundingBox())!;
  expect(
    box.y + box.height < sel.top || box.y > sel.bottom,
    `pill ${box.y}–${box.y + box.height}, words ${sel.top}–${sel.bottom}`,
  ).toBe(true);
  expect(box.y).toBeLessThan(200);

  // words high up: the pill stays at the foot
  await selectOnScreen(page, 'high');
  await expect.poll(async () => (await pill.boundingBox())!.y).toBeGreaterThan(500);
});

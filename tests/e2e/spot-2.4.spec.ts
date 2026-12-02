import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2.4 spot invariance: the first words on screen are a promise. Whatever the reader changes and
 * changes back (bars, theme, text size, rotation, closing the app), the same words open the page.
 */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

const settled = (page: Page) => page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));

/** The first few words of the book page on screen. */
const topWords = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll('.sp-flow p, .sp-flow h2, .sp-flow h3, .sp-flow h4')) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
        const re = /\S+/g;
        let m;
        while ((m = re.exec(t.data)) && out.length < 4) {
          const rg = document.createRange();
          rg.setStart(t, m.index);
          rg.setEnd(t, m.index + 1);
          const r = rg.getClientRects()[0];
          if (r && r.left >= 0 && r.right <= innerWidth) out.push(m[0].replace(/­/g, ''));
        }
        if (out.length >= 4) return out.join(' ');
      }
    }
    return out.join(' ');
  });

async function settings(page: Page) {
  await page.mouse.click(195, 420); // the middle: reader bars
  await page.getByRole('button', { name: 'Reading settings' }).click();
  const panel = page.getByRole('dialog', { name: 'Reading settings' });
  await expect(panel).toBeVisible();
  return panel;
}
async function closeSettings(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Reading settings' })).toBeHidden();
}

test('Spread keeps the first words on screen through every change and back', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, 'novel.pdf'));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await settled(page);
  for (let i = 0; i < 6; i++) {
    await page.mouse.click(360, 420);
    await page.waitForTimeout(450);
  }
  const spot = await topWords(page);
  expect(spot.split(' ')).toHaveLength(4);

  // reader bars in and out
  await page.mouse.click(195, 420);
  await page.waitForTimeout(500);
  await page.mouse.click(195, 420);
  await page.waitForTimeout(500);
  expect(await topWords(page), 'bars').toBe(spot);

  // theme there and back
  let panel = await settings(page);
  await panel.getByRole('radio', { name: 'Sepia' }).click();
  await settled(page);
  await panel.getByRole('radio', { name: 'Light' }).click();
  await settled(page);
  await closeSettings(page);
  expect(await topWords(page), 'theme').toBe(spot);

  // text size up and back down
  panel = await settings(page);
  await panel.getByRole('button', { name: 'Larger text' }).click();
  await settled(page);
  await panel.getByRole('button', { name: 'Smaller text' }).click();
  await settled(page);
  await closeSettings(page);
  expect(await topWords(page), 'text size').toBe(spot);

  // rotated and back
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.height, height: vp.width });
  await page.waitForTimeout(400);
  await settled(page);
  await page.setViewportSize(vp);
  await page.waitForTimeout(400);
  await settled(page);
  expect(await topWords(page), 'rotation').toBe(spot);

  // the app closed and opened again
  await page.waitForTimeout(1500); // the spot is saved a moment after the last change
  await page.reload();
  // Owl may reopen the book by itself; if it shows the library, open it
  const open = page.getByRole('button', { name: /^Open / }).first();
  await expect(open.or(page.locator('.sp-flow > *').first())).toBeAttached();
  if (await open.isVisible()) await open.click();
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await settled(page);
  expect(await topWords(page), 'reopen').toBe(spot);
});

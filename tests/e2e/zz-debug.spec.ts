import { test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
test('debug counts', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, 'novel.pdf'));
  await page.getByRole('button', { name: /^Open / }).first().click();
  await page.locator('.sp-flow > *').first().waitFor({ state: 'attached' });
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
  const info = await page.evaluate(() => ({
    fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family + ' ' + f.weight + ' ' + f.style),
    ff: getComputedStyle(document.querySelector('.sp-flow p')!).fontFamily,
    fw: getComputedStyle(document.querySelector('.sp-flow p')!).fontWeight,
    cw: (document.querySelector('.sp-flow') as HTMLElement).style.columnWidth,
    ua: navigator.userAgent,
    dpr: devicePixelRatio, w: innerWidth, h: innerHeight,
  }));
  console.log('INFO', JSON.stringify(info));
  const words = (p: Page) => p.evaluate(() => {
    let n = 0;
    for (const el of document.querySelectorAll('.sp-flow p, .sp-flow h2, .sp-flow h3, .sp-flow h4')) {
      const sec = el.closest('.sp-sec')!.getBoundingClientRect();
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
        const re = /\S+/g; let m;
        while ((m = re.exec(t.data))) {
          const rg = document.createRange(); rg.setStart(t, m.index); rg.setEnd(t, m.index + 1);
          const r = rg.getClientRects()[0];
          if (r && r.left >= 0 && r.left < innerWidth && r.left >= sec.left && r.right <= sec.right + 1) n++;
        }
      }
    }
    return n;
  });
  const c = [await words(page)];
  for (let i = 0; i < 14; i++) { await page.mouse.click(360, 420); await page.waitForTimeout(450); c.push(await words(page)); }
  console.log('COUNTS', c.join(','));
});

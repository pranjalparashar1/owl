import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.1 Spread mode: the text set as book pages, turned sideways. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function openInSpread(page: Page, file: string) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, file));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
}

/** The words on the book page on screen (laid out inside its section's kept pages). */
const words = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll('.sp-flow p, .sp-flow h2, .sp-flow h3, .sp-flow h4')) {
      const sec = el.closest('.sp-sec')!.getBoundingClientRect();
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
        const re = /\S+/g;
        let m;
        while ((m = re.exec(t.data))) {
          const rg = document.createRange();
          rg.setStart(t, m.index);
          rg.setEnd(t, m.index + 1);
          const r = rg.getClientRects()[0];
          if (r && r.left >= 0 && r.left < innerWidth && r.left >= sec.left && r.right <= sec.right + 1) out.push(m[0]);
        }
      }
    }
    return out;
  });
const turn = async (page: Page, dir: 1 | -1) => {
  await page.mouse.click(dir > 0 ? 360 : 30, 420);
  await page.waitForTimeout(450);
};

test('Spread sets the novel as full book pages that carry on across PDF pages', { tag: '@smoke' }, async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  const first = await words(page);
  expect(first.slice(0, 4).join(' ')).toBe('Chapter 1: The Ferry');
  // the running head ("The Salt Road") and the page number are gone
  expect(first).not.toContain('Salt');
  const seen: string[][] = [first];
  for (let i = 0; i < 14; i++) {
    await turn(page, 1);
    seen.push(await words(page));
  }
  // every page but a chapter's last is full (no half-empty pages at PDF page breaks)
  const counts = seen.map((w) => w.length);
  expect(counts.filter((n) => n < 100).length).toBeLessThanOrEqual(2);
  // page 1's last paragraph runs on into page 2 within one paragraph (no break, no hyphen)
  const text = seen.flat().join(' ');
  expect(text).toContain('let herself forget why they had come.');
  // and back again lands on the same pages
  for (let i = 0; i < 14; i++) await turn(page, -1);
  expect(await words(page)).toEqual(first);
});

test('a paper keeps its figures and table as pictures and its two columns in order', async ({ page }) => {
  await openInSpread(page, 'paper.pdf');
  // three crops: the diagram, the photo and the table
  for (let i = 0; i < 12 && (await page.locator('figure.sp-fig').count()) < 3; i++) await turn(page, 1);
  await expect(page.locator('figure.sp-fig')).toHaveCount(3);
  await expect(page.locator('figure.sp-fig canvas').first()).toBeAttached();
  const heads = await page.locator('.sp-flow h4').allTextContents();
  expect(heads.slice(0, 3)).toEqual(['1 Introduction', '2 Related Work', '3 Method']);
});

test('a scan is trimmed into strips, and switching modes keeps the spot', async ({ page }) => {
  await openInSpread(page, 'scan.pdf');
  await expect(page.locator('figure.sp-scan').first()).toBeAttached();
  await turn(page, 1);
  await turn(page, 1);
  // to Classic and back: the same book page
  const before = await page.evaluate(
    () => (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread.screen.current,
  );
  await page.mouse.click(195, 420);
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await page.getByRole('radio', { name: 'Classic' }).click();
  await expect(page.locator('.pdf-page').first()).toBeAttached();
  await expect(page.locator('footer')).toContainText(/Page [23] of 3/);
  if (!(await page.locator('footer[aria-hidden="false"]').count()))
    await page.evaluate(() => {
      const s = document.querySelector('.pdf-scroller')!;
      s.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 195, clientY: 420 }));
    });
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await page.getByRole('radio', { name: 'Spread' }).click();
  await page.waitForFunction(() => !!document.querySelector('.sp-sec') && !document.querySelector('.sp-view[data-busy]'));
  const after = await page.evaluate(
    () => (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread.screen.current,
  );
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
});

test('2.1.0.1: letters lost to ligatures come back, and a compound keeps its hyphen', async ({ page }) => {
  await openInSpread(page, 'ligatures.pdf');
  const text = (await words(page)).join(' ');
  expect(text).toContain('his financial manager');
  expect(text).toContain('self-serving man, fled the office.');
});

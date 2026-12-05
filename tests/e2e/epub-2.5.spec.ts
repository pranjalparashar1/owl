import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.5: EPUBs, read in Spread. lantern.epub is made by fixtures/make-epub.py. */
const LANTERN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'lantern.epub');

async function openLantern(page: Page) {
  await page.addInitScript(() => {
    // Classic is the saved mode: an EPUB still opens in Spread
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'black', readingMode: 'classic', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(LANTERN);
  await expect(page.getByText('The Lantern Engine')).toBeVisible();
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await page.waitForFunction(() => document.querySelector('.sp-flow') && !document.querySelector('.sp-view[data-busy]'));
}
const label = (page: Page) => page.locator('[data-part="Scrubber"]').getAttribute('aria-valuetext');
const turn = async (page: Page) => {
  await page.mouse.click(370, 420);
  await page.waitForTimeout(450);
};

test('an EPUB imports with its cover and reads in Spread, with its contents', { tag: '@smoke' }, async ({ page }) => {
  await openLantern(page);
  expect(await page.locator('.pdf-scroller').count()).toBe(0);
  // the cover page is the book's own picture, in true colours
  await expect(page.locator('figure.sp-pic img').first()).toBeAttached();
  expect(await label(page)).toMatch(/^Page 1 of \d+$/);
  // the contents: three chapters and a section
  await page.locator('[data-part="Chapter title"]').click();
  await expect(page.getByText('Chapter Two: The Engine')).toBeVisible();
  await expect(page.getByText('The Loom')).toBeVisible();
  await page.getByText('Chapter Two: The Engine').click();
  await expect(page.locator('h2.sp-h', { hasText: 'Chapter Two' })).toBeInViewport();
  const at = await label(page);
  await turn(page);
  expect(await label(page)).not.toBe(at);
  // Settings: no Reading (Classic) row and no Zoom
  await page.mouse.click(195, 420);
  await page.locator('[data-part="Settings button"]').click();
  await expect(page.getByText('Text size', { exact: false })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Classic' })).toHaveCount(0);
});

test('an EPUB reopens at its place and exports a selection as Markdown', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openLantern(page);
  for (let i = 0; i < 4; i++) await turn(page);
  const at = await label(page);
  // select the first words of a paragraph on screen, then ✂
  await page.mouse.click(195, 420);
  await page.waitForTimeout(450);
  const whole = await page.evaluate(() => {
    const p = [...document.querySelectorAll('.sp-flow p.sp-p')].find((el) => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.top > 0 && r.bottom < innerHeight;
    })!;
    const t = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode() as Text;
    const r = document.createRange();
    r.setStart(t, 3);
    r.setEnd(t, 40);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    return p.textContent!.replace(/\u00ad/g, '');
  });
  await page.locator('[data-part="Clip button"]').click();
  await expect(page.getByRole('radio', { name: 'PDF' })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Markdown' }).click();
  const sheet = page.locator('[data-part="Export sheet"]');
  await expect(sheet).toContainText('— *The Lantern Engine*, Owl Fixtures');
  // whole words only, never a cut one
  const md = (await sheet.innerText()).split('\n').find((l) => l.startsWith('> ') && !l.includes('—'))!;
  const words = md
    .slice(2)
    .split(/[\s,.]+/)
    .filter(Boolean);
  expect(words.length).toBeGreaterThan(4);
  for (const w of words) expect(whole).toMatch(new RegExp(`(^|[^\\p{L}])${w}($|[^\\p{L}])`, 'u'));
  await page.getByLabel('Close export').click();
  // back to the library and in again: the same page
  await page.waitForTimeout(800);
  await page.locator('[data-part="Back button"]').click();
  await expect(page.getByRole('button', { name: /^Open / }).first()).toBeVisible();
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await page.waitForFunction(() => document.querySelector('.sp-flow') && !document.querySelector('.sp-view[data-busy]'));
  expect(await label(page)).toBe(at);
});

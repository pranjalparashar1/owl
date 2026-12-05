import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2.5.5.21 (pranjal, pages 608 and 617): what Spread makes of display lines and photos. opener.pdf
 * is made by fixtures/make-opener.py: a chapter opener whose subtitle the book breaks over two
 * centred lines, a title over two lines, a caption over two lines, an epigraph of verse, and a dark
 * photo with a short caption.
 */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

type Blk = { k: string; text: string; center?: boolean; level?: number };
type Flow = { scanned?: boolean; blocks: Array<{ k: string; center?: boolean; level?: number; runs?: Array<{ t: string }> }> };
const flowOf = (page: Page, n: number) =>
  page.evaluate((n) => {
    const f = (window as unknown as { __owlSpread: { flows: { current: Map<number, Flow> } } }).__owlSpread.flows.current.get(n);
    if (!f) return null;
    return {
      scanned: !!f.scanned,
      blocks: f.blocks.map((b) => ({ k: b.k, center: b.center, level: b.level, text: (b.runs ?? []).map((r) => r.t).join('') })),
    } as { scanned: boolean; blocks: Blk[] };
  }, n);

test('centred titles, subtitles and captions broken over lines stay whole; verse keeps its lines', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'black', readingMode: 'spread', textSize: 2 })),
  );
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, 'opener.pdf'));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await page.waitForFunction(() => document.querySelector('.sp-flow') && !document.querySelector('.sp-view[data-busy]'));
  await expect.poll(async () => (await flowOf(page, 6)) !== null).toBe(true);

  // the opener: title centred, its subtitle one centred line under it (was "Twitter," / a flush-left line)
  const p2 = (await flowOf(page, 2))!.blocks;
  expect(p2.map((b) => b.text)).toEqual(['82', 'The Takeover', 'Twitter, Thursday, October 27, 2022']);
  expect(p2[1].center).toBe(true);
  expect(p2[2]).toMatchObject({ k: 'h', center: true });
  await expect(page.locator('.sp-sub').first()).toHaveText(/Twitter, Thursday, October 27, 2022/);

  // a title over two lines is one heading
  const p3 = (await flowOf(page, 3))!.blocks;
  expect(p3[1]).toMatchObject({ k: 'h', text: 'The Long Night Before the Closing Bell' });

  // a caption over two lines is one caption
  const p4 = (await flowOf(page, 4))!.blocks;
  expect(p4.map((b) => b.k).slice(0, 2)).toEqual(['fig', 'cap']);
  expect(p4[1].text).toBe('Antonio Gracias, Kyle Corcoran, Kate Claassen, and Musk with Pappy Van Winkle bourbon');

  // verse: three lines, three blocks
  const p5 = (await flowOf(page, 5))!.blocks;
  expect(p5.slice(0, 3).map((b) => b.text)).toEqual([
    'The woods are lovely, dark and deep,',
    'But I have promises to keep,',
    'And miles to go before I sleep.',
  ]);

  // a dark photo with a short caption: a picture and its caption in text, not a trimmed scan
  const p6 = (await flowOf(page, 6))!;
  expect(p6.scanned).toBe(false);
  expect(p6.blocks.map((b) => [b.k, b.text])).toEqual([
    ['fig', ''],
    ['cap', 'James and Andrew Musk'],
  ]);
});

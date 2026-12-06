import { expect, test } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.7.5.4 (pranjal: "Lookup has been frozen in Spread"). Since 2.7.3 a finger on the page armed the
 * pinch's switch over the whole page, under that finger too, so iOS's long press found a switch,
 * not words: nothing was selected and Look up never came. The switch now leaves the finger's spot
 * to the words, and still lies where a pinch's second finger lands. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

test('a finger held on the words has the words under it, a second finger has the switch', async ({ page }) => {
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

  const word = await page.evaluate(() => {
    const p = [...document.querySelectorAll('.sp-flow p')].find((el) => {
      const r = el.getBoundingClientRect();
      return r.top > 150 && r.left >= 0 && r.right <= innerWidth && r.bottom < innerHeight - 150;
    })!;
    const r = p.getBoundingClientRect();
    return { x: r.left + 60, y: r.top + 10 };
  });
  const under = (x: number, y: number) =>
    page.evaluate(
      ([x, y]) => {
        const e = document.elementFromPoint(x, y)!;
        return e.closest('.sp-pinch-hx') ? 'switch' : e.closest('.sp-flow') ? 'words' : e.className;
      },
      [x, y],
    );
  const armed = () => page.evaluate(() => 'armed' in document.querySelector<HTMLElement>('.sp-pinch-hx')!.dataset);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: word.x, y: word.y, id: 1 }] });
  await expect.poll(armed).toBe(true);
  // the long press's spot: the words, also where the finger has crept a little
  expect(await under(word.x, word.y)).toBe('words');
  expect(await under(word.x + 20, word.y - 12)).toBe('words');
  // where a pinch's second finger lands: the switch
  expect(await under(word.x + 160, word.y + 140)).toBe('switch');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(armed).toBe(false);
  expect(await page.evaluate(() => document.querySelector<HTMLElement>('.sp-pinch-hx')!.style.clipPath)).toBe('');
});

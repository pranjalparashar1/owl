import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.7.5.4 (pranjal: "Lookup has been frozen in Spread"). Since 2.7.3 a finger on the page armed the
 * pinch's switch over the whole page, under that finger too, so iOS's long press found a switch,
 * not words: nothing was selected and Look up never came. The switch now leaves the finger's spot
 * to the words, and still lies where a pinch's second finger lands. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function openNovel(page: Page) {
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
const wordSpot = (page: Page) =>
  page.evaluate(() => {
    const p = [...document.querySelectorAll('.sp-flow p')].find((el) => {
      const r = el.getBoundingClientRect();
      return r.top > 150 && r.left >= 0 && r.right <= innerWidth && r.bottom < innerHeight - 150;
    })!;
    const r = p.getBoundingClientRect();
    return { x: r.left + 60, y: r.top + 10 };
  });
/** Selects the word at a point, as iOS's long press does. */
const selectAt = (page: Page, at: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const c = document.caretRangeFromPoint(x, y)!;
    const t = c.startContainer as Text;
    let a = c.startOffset;
    let b = a;
    while (a > 0 && /\w/.test(t.data[a - 1])) a--;
    while (b < t.data.length && /\w/.test(t.data[b])) b++;
    const r = document.createRange();
    r.setStart(t, a);
    r.setEnd(t, Math.max(b, a + 1));
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
  }, at);

test('a finger held on the words has the words under it, a second finger has the switch', async ({ page }) => {
  await openNovel(page);

  const word = await wordSpot(page);
  const armed = () => page.evaluate(() => 'armed' in document.querySelector<HTMLElement>('.sp-pinch-hx')!.dataset);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: word.x, y: word.y, id: 1 }] });
  // read in one go, well inside the 300 ms before a resting finger puts the switch away
  const seen = await page.evaluate(({ x, y }) => {
    const under = (px: number, py: number) => {
      const e = document.elementFromPoint(px, py)!;
      return e.closest('.sp-pinch-hx') ? 'switch' : e.closest('.sp-flow') ? 'words' : e.className;
    };
    return {
      armed: 'armed' in document.querySelector<HTMLElement>('.sp-pinch-hx')!.dataset,
      press: under(x, y),
      crept: under(x + 20, y - 12),
      second: under(x + 160, y + 140),
    };
  }, word);
  // the long press's spot: the words, also where the finger has crept a little; where a pinch's
  // second finger lands: the switch
  expect(seen).toEqual({ armed: true, press: 'words', crept: 'words', second: 'switch' });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(armed).toBe(false);
  expect(await page.evaluate(() => document.querySelector<HTMLElement>('.sp-pinch-hx')!.style.clipPath)).toBe('');
});

/** 2.7.5.5 (pranjal: a selection dragged over "San Francisco" stopped at "San Francis"): the finger
 * slid past the hole onto the switch. Words selected, or a finger at rest, put the switch away. */
test('the switch goes once words are selected, once a finger rests, and never comes for a handle', async ({ page }) => {
  await openNovel(page);
  const word = await wordSpot(page);
  const armed = () => page.evaluate(() => 'armed' in document.querySelector<HTMLElement>('.sp-pinch-hx')!.dataset);
  const cdp = await page.context().newCDPSession(page);
  const press = () =>
    cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: word.x, y: word.y, id: 1 }] });
  const lift = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  // a finger at rest is a press to select
  await press();
  await expect.poll(armed).toBe(true);
  await expect.poll(armed, { timeout: 1500 }).toBe(false);
  await lift();

  // words selected under a finger still down (iOS's long press): the switch goes at once
  await press();
  await expect.poll(armed).toBe(true);
  await selectAt(page, word);
  await expect.poll(armed, { timeout: 200 }).toBe(false);
  await lift();

  // a finger on a selection (its handle): no switch at all
  await selectAt(page, word);
  await press();
  await page.waitForTimeout(50);
  expect(await armed()).toBe(false);
  await lift();
});

import { expect, test } from '@playwright/test';
import { closeFingers, fingers, OPEN_WALL, openInSpread } from './helpers';

/**
 * 2.7.1 (pranjal: the pinch into the gallery stuttered; use the phone's graphics engine). The page
 * moves by Web Animations only (no style transform is ever written), the wall is hung before the
 * fingers let go, and a page picked on the wall is laid out before it flies out.
 */

type Spy = { writes: string[]; lifts: Array<{ folio: number; gallery: boolean }> };

test('the page flies into its frame and out of it on the GPU', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  for (let i = 0; i < 3; i++) {
    await page.mouse.click(360, 420);
    await page.waitForTimeout(420);
  }
  // every inline style the book is given, and what Spread shows each time the page lifts over the wall
  await page.evaluate(() => {
    const w = window as unknown as {
      __spy: Spy;
      __owlSpread: {
        chain: { current: Array<{ first: number; screens: number; folios: number[] }> };
        screen: { current: number };
      };
    };
    const book = document.querySelector<HTMLElement>('.sp-book')!;
    w.__spy = { writes: [], lifts: [] };
    let z = '';
    new MutationObserver(() => {
      const style = book.getAttribute('style') ?? '';
      w.__spy.writes.push(style);
      if (book.style.zIndex === '46' && z !== '46') {
        const { chain, screen } = w.__owlSpread;
        const s = chain.current.find((c) => screen.current >= c.first && screen.current < c.first + c.screens);
        w.__spy.lifts.push({ folio: s?.folios[screen.current - s.first] ?? -1, gallery: !!document.querySelector('.gallery') });
      }
      z = book.style.zIndex;
    }).observe(book, { attributes: true, attributeFilter: ['style'] });
  });
  const spy = () => page.evaluate(() => (window as unknown as { __spy: Spy }).__spy);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(240) });
  await closeFingers(cdp, page, 240, 150, 8);
  // mid-pinch: the wall is already hung, out of sight and out of reach; the page is a layer moved by
  // animations, its style transform untouched
  const hung = page.locator('.gallery[data-standby]');
  await expect(hung).toBeAttached();
  expect(await hung.evaluate((el) => (el as HTMLElement).inert)).toBe(true);
  await expect(page.getByRole('dialog', { name: /^Gallery/ })).toHaveCount(0);
  const mid = await page.locator('.sp-book').evaluate((el) => ({
    transform: el.style.transform,
    willChange: el.style.willChange,
    moving: el.getAnimations().some((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => 'transform' in k)),
  }));
  expect(mid).toEqual({ transform: '', willChange: 'transform', moving: true });
  await closeFingers(cdp, page, 150, 90, 4);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  const gallery = page.getByRole('dialog', { name: /^Gallery/ });
  await expect(gallery).toBeVisible();
  // landed: the page is back in place behind the wall, nothing left on it
  await expect.poll(() => page.locator('.sp-book').evaluate((el) => el.getAttribute('style') ?? '')).not.toContain('z-index');
  await expect(page.locator('.gallery-frame[data-away]')).toHaveCount(0);
  expect(await page.locator('.sp-book').evaluate((el) => el.getAnimations().length)).toBe(0);

  // a page picked: laid out under the wall first, then it flies out of its frame
  const current = Number(await gallery.locator('.gallery-piece[aria-current]').getAttribute('data-page'));
  const target = current + 5;
  await gallery.locator(`.gallery-piece[data-page="${target}"]`).click();
  await expect(page.locator(OPEN_WALL)).toHaveCount(0);
  const s = await spy();
  expect(s.lifts).toHaveLength(2);
  expect(s.lifts[1].gallery).toBe(true);
  expect(s.lifts[1].folio).toBeGreaterThanOrEqual(target);
  // nothing ever wrote a transform or opacity to the page
  expect(s.writes.filter((w) => /(^|;\s*)(transform|opacity):/.test(w))).toEqual([]);
  await expect.poll(() => page.locator('.sp-book').evaluate((el) => el.getAttribute('style') ?? '')).toBe('');
});

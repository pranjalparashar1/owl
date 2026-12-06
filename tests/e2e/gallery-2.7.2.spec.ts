import { expect, test, type CDPSession, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.7.4: a wall hung at rest (out of sight, not painted) is still in the page; this is the one in use */
const OPEN_WALL = ".gallery:not([data-standby='rest'])";

/**
 * 2.7.2 (pranjal: the gallery took half a second to bring its pages). The pages the wall opens on
 * are drawn while the fingers close, so they're in their frames before the wall is seen, and every
 * picture is kept (IndexedDB), so the next open draws nothing.
 */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function openInSpread(page: Page, upload: boolean) {
  if (upload) {
    await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, 'novel.pdf'));
    await page
      .getByRole('button', { name: /^Open / })
      .first()
      .click();
  }
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
}

const at = (d: number) => [
  { x: 196 - d / 2, y: 420, id: 0 },
  { x: 196 + d / 2, y: 420, id: 1 },
];
async function close(cdp: CDPSession, page: Page, from: number, to: number, steps: number) {
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(from + ((to - from) * i) / steps) });
    await page.waitForTimeout(20);
  }
}

/** frames on screen, and how many of them show their picture */
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.gallery');
    if (!root) return null;
    const frames = [...root.querySelectorAll('.gallery-frame')].filter((f) => {
      const r = f.getBoundingClientRect();
      return r.bottom > 0 && r.top < root.clientHeight;
    });
    const drawn = frames.filter((f) => {
      const img = f.querySelector('img');
      return !!img && img.complete && img.naturalWidth > 0;
    });
    return { frames: frames.length, drawn: drawn.length, standby: root.hasAttribute('data-standby') };
  });

test('the wall opens on its pictures, and keeps them for the next time', async ({ page }) => {
  // every picture the render worker is asked to draw for the wall (264 px wide)
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
    const w = window as unknown as { __draws: number[] };
    w.__draws = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: unknown, ...rest: unknown[]) {
      const m = msg as { type?: string; width?: number; page?: number };
      if (m?.type === 'render' && m.width === 264 && m.page) w.__draws.push(m.page);
      return (post as (...a: unknown[]) => void).call(this, msg, ...rest);
    } as typeof Worker.prototype.postMessage;
  });
  await page.goto('/');
  await openInSpread(page, true);
  for (let i = 0; i < 3; i++) {
    await page.mouse.click(360, 420);
    await page.waitForTimeout(420);
  }

  // fingers closing and still down: the wall is hung out of sight, and its pictures come in already
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(240) });
  await close(cdp, page, 240, 120, 8);
  await expect
    .poll(async () => {
      const s = await onScreen(page);
      return s && s.standby && s.frames > 0 && s.drawn === s.frames;
    })
    .toBe(true);
  await close(cdp, page, 120, 90, 2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const gallery = page.getByRole('dialog', { name: /^Gallery/ });
  await expect(gallery).toBeVisible();
  const open = await onScreen(page);
  expect(open?.drawn).toBe(open?.frames);

  // closed: the pictures are written to IndexedDB under Spread's own name, beside Classic's
  await page.keyboard.press('Escape');
  await expect(page.locator(OPEN_WALL)).toHaveCount(0);
  const kept = async () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const req = indexedDB.open('owlreader');
          req.onsuccess = () => {
            const all = req.result.transaction('thumbs').objectStore('thumbs').getAll();
            all.onsuccess = () =>
              resolve((all.result as Array<{ theme: string }>).filter((r) => r.theme === 'wall|light|images7').length);
          };
        }),
    );
  await expect.poll(kept).toBeGreaterThanOrEqual(open!.frames);

  // the next time (the app opened afresh, straight back into the book): the wall opens from storage
  // and the worker draws none of its pictures again
  await page.reload();
  await openInSpread(page, false);
  await page.evaluate(() => ((window as unknown as { __draws: number[] }).__draws = []));
  const cdp2 = await page.context().newCDPSession(page);
  await cdp2.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(240) });
  await close(cdp2, page, 240, 90, 8);
  await cdp2.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(gallery).toBeVisible();
  const again = await onScreen(page);
  expect(again?.drawn).toBe(again?.frames);
  expect(await page.evaluate(() => (window as unknown as { __draws: number[] }).__draws)).toEqual([]);
});

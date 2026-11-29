import { expect, test, type Page } from '@playwright/test';
import { closeSettings, goToPage, importChronicle, openChronicle, openSettings, showChrome } from './helpers';

/**
 * 2.0.3.4. Chromium has no notch, so `env(safe-area-inset-*)` is 0 here. These tests rewrite the
 * built stylesheet with an iPhone 14 Pro's portrait insets (59 px top, 34 px bottom) so the
 * portrait layout under the status bar and home indicator can be checked.
 */
const TOP = 59;
const BOTTOM = 34;

async function withPortraitInsets(page: Page) {
  await page.route(/\/assets\/.*\.css$/, async (route) => {
    const res = await route.fetch();
    const css = (await res.text())
      .replace(/env\(safe-area-inset-top\)/g, `${TOP}px`)
      .replace(/env\(safe-area-inset-bottom\)/g, `${BOTTOM}px`)
      .replace(/env\(safe-area-inset-(left|right)\)/g, '0px');
    await route.fulfill({ response: res, body: css });
  });
}

async function setTheme(page: Page, name: string) {
  const panel = await openSettings(page);
  await panel.getByRole('radio', { name }).click();
  await closeSettings(page);
  // the theme change crossfades with a view transition; let it finish before hit-testing
  await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running'));
}

const THEMES = ['Light', 'Sepia', 'Dark', 'Black'] as const;

test('bar title and settings controls are sans-serif in every theme', async ({ page }) => {
  await importChronicle(page);
  await openChronicle(page);
  for (const theme of THEMES) {
    await setTheme(page, theme);
    await showChrome(page);
    const title = await page
      .locator('header button[aria-haspopup="menu"] span, header div.truncate')
      .first()
      .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(title, `${theme} bar title`).not.toMatch(/serif,|New York|Georgia/);
    expect(title, `${theme} bar title`).toMatch(/system-ui|-apple-system/);
    const panel = await openSettings(page);
    const swatch = await panel
      .getByRole('radio', { name: theme })
      .locator('span')
      .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(swatch, `${theme} theme swatch`).not.toMatch(/ui-serif|New York|Georgia/);
    await closeSettings(page);
  }
});

for (const theme of THEMES) {
  test(`${theme}, portrait: pages run under the home indicator; a page-colour band sits only behind the clock (2.0.3.5)`, async ({
    page,
  }) => {
    await withPortraitInsets(page);
    await importChronicle(page);
    await openChronicle(page);
    await setTheme(page, theme);
    await goToPage(page, 3);
    // hide the bars, as when reading
    await page.evaluate(() => document.querySelector('.pdf-scroller')!.scrollBy(0, 40));
    await expect(page.locator('footer[aria-hidden="true"]')).toHaveCount(1);
    await expect(page.locator('header')).toBeHidden();
    const probe = await page.evaluate(
      ({ top, bottom }) => {
        const x = innerWidth / 2;
        const scroller = document.querySelector('.pdf-scroller')!;
        // what's opaque over the book at (x, y), with its colour. The band behind the clock is
        // pointer-events: none, so hit-testing alone wouldn't see it
        const covered = (y: number) =>
          [...document.querySelectorAll<HTMLElement>('body *')]
            .filter((el) => !el.contains(scroller) && !scroller.contains(el))
            .filter((el) => {
              const cs = getComputedStyle(el);
              if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
              if (cs.backgroundColor === 'rgba(0, 0, 0, 0)' || cs.backgroundColor === 'transparent') return false;
              const r = el.getBoundingClientRect();
              return r.left <= x && r.right >= x && r.top <= y && r.bottom > y;
            })
            .map((el) => `${el.className || el.tagName} ${getComputedStyle(el).backgroundColor}`);
        const shell = document.querySelector('.reader-shell')?.getBoundingClientRect();
        const swatch = document.createElement('div');
        swatch.style.background = 'var(--reader-bg)';
        document.body.append(swatch);
        const readerBg = getComputedStyle(swatch).backgroundColor;
        swatch.remove();
        return {
          // under the clock and just below it (where iOS 26 blurs): the band; below that and under
          // the home indicator: the book
          statusBar: covered(top / 2),
          belowClock: covered(top * 1.3),
          belowBand: covered(top * 1.5),
          homeIndicator: covered(innerHeight - bottom / 2),
          // the screen behind the reader (what iOS shows where its viewport falls short) is page colour
          body: getComputedStyle(document.body).backgroundColor,
          readerBg,
          shellBottom: shell ? Math.round(shell.bottom) : -1,
          shellTop: shell ? Math.round(shell.top) : -1,
          vh: innerHeight,
        };
      },
      { top: TOP, bottom: BOTTOM },
    );
    expect(probe.statusBar).toEqual([`status-shield ${probe.readerBg}`]);
    expect(probe.belowClock).toEqual([`status-shield ${probe.readerBg}`]);
    expect(probe.belowBand).toEqual([]);
    expect(probe.homeIndicator).toEqual([]);
    expect(probe.body).toBe(probe.readerBg);
    expect(probe.shellTop).toBe(0);
    expect(probe.shellBottom).toBe(probe.vh);
    // page 1 still starts clear of the clock at rest
    await page.evaluate(() => (document.querySelector('.pdf-scroller')!.scrollTop = 0));
    const firstTop = await page.locator('.pdf-page[data-page="1"]').evaluate((el) => el.getBoundingClientRect().top);
    expect(firstTop).toBeGreaterThanOrEqual(TOP);
  });
}

test('the bars still sit clear of the status bar and home indicator', async ({ page }) => {
  await withPortraitInsets(page);
  await importChronicle(page);
  await openChronicle(page);
  await showChrome(page);
  const back = await page.getByRole('button', { name: 'Back to Library' }).boundingBox();
  const scrub = await page.locator('input.scrubber').boundingBox();
  expect(back!.y).toBeGreaterThanOrEqual(TOP);
  expect(scrub!.y + scrub!.height).toBeLessThanOrEqual(page.viewportSize()!.height - BOTTOM);
});

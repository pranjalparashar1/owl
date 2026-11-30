import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { goToPage, importChronicle, mockWikipedia, openChronicle, selectWord, tapPill } from './helpers';

/** 2.1.2.3: coming back to Owl after reading on Wikipedia froze it. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

/** Answers within 4 s, or the main thread is stuck. */
const responsive = (page: Page) =>
  Promise.race([
    page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(true)))),
    new Promise((r) => setTimeout(() => r(false), 4000)),
  ]);

test('in an iOS Home Screen app, links out go to Safari itself, not the in-app sheet', async ({ browser }) => {
  const context = await browser.newContext({
    userAgent: IOS_UA,
    viewport: { width: 390, height: 664 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  await mockWikipedia(page);
  await importChronicle(page);
  await openChronicle(page);
  await goToPage(page, 3);
  await selectWord(page, 'Bumpgate', 3);
  const drawer = await tapPill(page, 'Bumpgate');
  const wiki = drawer.getByRole('link', { name: /Read this section on Wikipedia/ });
  await expect(wiki).toHaveAttribute('href', 'x-safari-https://en.m.wikipedia.org/wiki/Nvidia#Laptop_GPU_failures');
  await expect(wiki).not.toHaveAttribute('target', /.*/);
  await expect(drawer.getByRole('link', { name: /on Google/ })).toHaveAttribute('href', /^x-safari-https:\/\/www\.google\.com\//);
  await context.close();
});

test('a Spread scan never hangs the app in a window narrower than its margins', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 })),
  );
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, 'scan.pdf'));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(page.locator('figure.sp-scan').first()).toBeAttached();
  for (const width of [1, 30, 390]) {
    await page.setViewportSize({ width, height: 664 });
    await page.waitForTimeout(400);
    expect(await responsive(page), `${width} px wide`).toBe(true);
  }
  await expect(page.locator('figure.sp-scan').first()).toBeAttached();
});

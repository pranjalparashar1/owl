import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeSettings, importChronicle, openChronicle, openSettings, selectWord, showReaderBars, clipSelected } from './helpers';

const FIGURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'figures.pdf');

async function openFigures(page: Page) {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(FIGURES);
  await page.getByRole('button', { name: 'Open Figure Sampler' }).click();
  await expect(page.locator('.pdf-page[data-page="1"] .pdf-canvas')).toBeAttached();
}

async function setTheme(page: Page, name: string) {
  const panel = await openSettings(page);
  await panel.getByRole('radio', { name }).click();
  await closeSettings(page);
}

/** RGB at fractions of page n's bitmap (x, y in 0..1 of the page). */
const pixels = (page: Page, n: number, points: Array<[number, number]>) =>
  page.evaluate(
    ({ n, points }) => {
      const c = document.querySelector<HTMLCanvasElement>(`.pdf-page[data-page="${n}"] .pdf-canvas`);
      if (!c) return null;
      const ctx = ((s: HTMLCanvasElement) => {
        const k = document.createElement('canvas');
        k.width = s.width;
        k.height = s.height;
        const x = k.getContext('2d', { willReadFrequently: true })!;
        x.drawImage(s, 0, 0);
        return x;
      })(c);
      return points.map(([x, y]) => [
        ...ctx.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data.slice(0, 3),
      ]);
    },
    { n, points },
  );

// A5 is 420×595 pt. Photo at x 30–210, y from top 110–230; chart at x 230–410.
const SKY = [60 / 420, 125 / 595] as [number, number]; // upper sky of the photo: deep blue
const SUN = [(30 + 180 * 0.75) / 420, (110 + 120 * 0.27) / 595] as [number, number]; // red sun
const CHART_BG = [400 / 420, 120 / 595] as [number, number]; // white chart background
const PAGE = [0.95, 0.95] as [number, number];

for (const [theme, bg] of [
  ['Dark', 31],
  ['Black', 0],
] as const) {
  test(`${theme}: photos keep their colours, page and white-background figures go dark`, async ({ page }) => {
    await openFigures(page);
    await setTheme(page, theme);
    await expect.poll(async () => (await pixels(page, 1, [PAGE]))?.[0][0]).toBe(bg);
    const [sky, sun, chartBg] = (await pixels(page, 1, [SKY, SUN, CHART_BG]))!;
    // a negative would turn the deep blue sky light orange/yellow; kept, it stays blue and darkish
    expect(sky[2]).toBeGreaterThan(sky[0] + 60);
    expect(sky[2]).toBeGreaterThan(120);
    expect(sky[0]).toBeLessThan(90); // and dark: inverted lightness would make it pale
    // the sun stays red (a negative would be cyan)
    expect(sun[0]).toBeGreaterThan(150);
    expect(sun[1]).toBeLessThan(80);
    // the chart's white background inverts with the page
    expect(Math.max(...chartBg)).toBeLessThan(60);
    // no CSS filter on the page bitmap (iOS guardrail)
    await expect(page.locator('.pdf-page[data-page="1"] .pdf-canvas')).toHaveCSS('filter', 'none');
  });
}

/** RGB at a fraction of page n from one layer (the page canvas or its detail tile), by screen position. */
const layerPixel = (page: Page, n: number, layer: string, [fx, fy]: [number, number]) =>
  page.evaluate(
    ({ n, layer, fx, fy }) => {
      const box = document.querySelector<HTMLElement>(`.pdf-page[data-page="${n}"]`);
      const c = box?.querySelector<HTMLCanvasElement>(layer);
      if (!box || !c) return null;
      const b = box.getBoundingClientRect();
      const r = c.getBoundingClientRect();
      const x = Math.floor(((b.left + b.width * fx - r.left) / r.width) * c.width);
      const y = Math.floor(((b.top + b.height * fy - r.top) / r.height) * c.height);
      if (x < 0 || y < 0 || x >= c.width || y >= c.height) return null;
      const k = document.createElement('canvas');
      k.width = c.width;
      k.height = c.height;
      const ctx = k.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(c, 0, 0);
      return [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)];
    },
    { n, layer, fx, fy },
  );

// Page 3: a black-and-white photo at x 60–360, y from top 60–460; pale sky above a grey rocket.
const BW_SKY = [(60 + 300 * 0.3) / 420, (60 + 400 * 0.1) / 595] as [number, number];
const BW_ROCKET = [(60 + 300 * 0.55) / 420, (60 + 400 * 0.5) / 595] as [number, number];

test('Black: a black-and-white photo with a pale sky stays a photo on the canvas and the sharp tile (2.0.1)', async ({
  page,
}) => {
  await openFigures(page);
  await setTheme(page, 'Black');
  await showReaderBars(page);
  await page.locator('input.scrubber').fill('3');
  await page.locator('input.scrubber').dispatchEvent('pointerup');
  await expect(page.locator('.pdf-page[data-page="3"] .pdf-detail')).toBeAttached();
  for (const layer of ['.pdf-canvas', '.pdf-detail']) {
    await expect.poll(() => layerPixel(page, 3, layer, BW_SKY).then((p) => p?.[0] ?? 0)).toBeGreaterThan(150);
    // a negative would turn the pale sky near-black and the grey rocket light grey
    const rocket = (await layerPixel(page, 3, layer, BW_ROCKET))!;
    expect(rocket[0]).toBeLessThan(110);
  }
});

// Page 4: a high-key black-and-white photo at x 60–360, y from top 60–480: ~78% overcast sky, a
// rocket with a dark shadowed side. 2.0.1 called it a figure (lots of light, few mid-greys).
const OC_SKY = [(60 + 300 * 0.15) / 420, (60 + 420 * 0.12) / 595] as [number, number];
const OC_SHADOW = [(60 + 300 * 0.5) / 420, (60 + 420 * 0.6) / 595] as [number, number];

test('Black: a high-key photo with an overcast sky stays a photo (2.0.2)', async ({ page }) => {
  await openFigures(page);
  await setTheme(page, 'Black');
  await showReaderBars(page);
  await page.locator('input.scrubber').fill('4');
  await page.locator('input.scrubber').dispatchEvent('pointerup');
  await expect(page.locator('.pdf-page[data-page="4"] .pdf-detail')).toBeAttached();
  for (const layer of ['.pdf-canvas', '.pdf-detail']) {
    // a negative turns the pale sky near-black and the rocket's shadowed side light grey
    await expect.poll(() => layerPixel(page, 4, layer, OC_SKY).then((p) => p?.[0] ?? 0)).toBeGreaterThan(140);
    expect((await layerPixel(page, 4, layer, OC_SHADOW))![0]).toBeLessThan(100);
  }
});

test('Black: the bar icons are white and the scrubber knob stands out, not amber on black (2.0.2)', async ({ page }) => {
  await openFigures(page);
  await setTheme(page, 'Black');
  await showReaderBars(page);
  const back = page.getByRole('button', { name: 'Back to Library' });
  await expect(back).toHaveCSS('color', 'rgb(243, 237, 227)');
  const scrub = await page.locator('input.scrubber').evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.getPropertyValue('--scrub-knob'), s.getPropertyValue('--scrub-fill')].map((v) => v.trim());
  });
  expect(scrub[0]).toBe('#fbf7f0');
  expect(scrub[1]).toBe('#e39552'); // 2.1.3.2: the owl colour (tawny), not 2.0.2's amber-on-ink
});

for (const theme of ['Light', 'Sepia', 'Dark', 'Black']) {
  test(`${theme}: the Look up pill's icon and words stand out from the pill (2.0.3)`, async ({ page }) => {
    await importChronicle(page);
    await openChronicle(page);
    await setTheme(page, theme);
    await selectWord(page, 'founded', 1);
    const pill = page.getByRole('button', { name: /^Look up/ });
    await expect(pill).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clip from selection' })).toHaveCount(0); // pill removed
    const [bg, icon, text] = await pill.evaluate((el) =>
      [el, el.querySelector('svg')!, el.querySelector('span')!].map((n, i) =>
        (i ? getComputedStyle(n).color : getComputedStyle(n).backgroundColor).match(/\d+/g)!.slice(0, 3).map(Number),
      ),
    );
    const lum = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    expect(Math.abs(lum(icon) - lum(bg))).toBeGreaterThan(120);
    expect(Math.abs(lum(text) - lum(bg))).toBeGreaterThan(120);
  });
}

test('Black: chrome is warm white but page ink stays neutral white; menus are warm grey above the black (2.1.1)', async ({
  page,
}) => {
  await openFigures(page);
  await setTheme(page, 'Black');
  await showReaderBars(page);
  const back = page.getByRole('button', { name: 'Back to Library' });
  // warm: more red than blue. Polled: the theme lands after its crossfade, and Light's ink (2.1.1)
  // is dark, where 2.1's amber icons passed by accident
  await expect
    .poll(async () => {
      const [r, , b] = (await back.evaluate((el) => getComputedStyle(el).color)).match(/\d+/g)!.map(Number);
      return r > 200 && r > b + 10;
    })
    .toBe(true);
  // the title line "Figures" on page 1 is ink: neutral white, not warm (2.0.3.1). Wait for the
  // Black canvas first: right after the switch page 1 may still be the white Light render.
  await expect.poll(async () => (await pixels(page, 1, [PAGE]))?.[0][0]).toBe(0);
  // mean colour of the bright pixels of the bold "Figures" heading (x 40–120, y 36–54 of 420×595 pt)
  const ink = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.pdf-page[data-page="1"] .pdf-canvas')!;
    const k = document.createElement('canvas');
    k.width = c.width;
    k.height = c.height;
    const x = k.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(c, 0, 0);
    const [x0, y0] = [Math.floor((c.width * 40) / 420), Math.floor((c.height * 36) / 595)];
    const d = x.getImageData(x0, y0, Math.floor((c.width * 80) / 420), Math.floor((c.height * 18) / 595)).data;
    const sum = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < d.length; i += 4)
      if (d[i] + d[i + 1] + d[i + 2] > 450) {
        sum[0] += d[i];
        sum[1] += d[i + 1];
        sum[2] += d[i + 2];
        n++;
      }
    return n ? sum.map((v) => v / n) : [0, 0, 0];
  });
  expect(ink[0]).toBeGreaterThan(150); // found the heading
  expect(Math.abs(ink[0] - ink[2])).toBeLessThan(6);
  expect(ink[0]).toBeGreaterThan(238); // full white like ReadEra, not 2.0.2's dim #e0e0e0 (2.0.3.2)
  const panel = await openSettings(page);
  const bg = (await panel.evaluate((el) => getComputedStyle(el).backgroundColor)).match(/\d+/g)!.map(Number);
  expect(bg[0]).toBeGreaterThanOrEqual(bg[2]); // warm grey like the ink, not 2.0.3's slate (2.1.1)
  expect(bg[0]).toBeGreaterThan(15); // and a layer above the black page
});

test('Dark: a full-page scan inverts like text instead of staying white', async ({ page }) => {
  await openFigures(page);
  await setTheme(page, 'Dark');
  await showReaderBars(page);
  await page.locator('input.scrubber').fill('2');
  await page.locator('input.scrubber').dispatchEvent('pointerup');
  await expect.poll(async () => (await pixels(page, 2, [[0.02, 0.02]]))?.[0][0] ?? 255).toBeLessThan(60);
});

test('Black theme makes the chrome pure black and is remembered', { tag: '@smoke' }, async ({ page }) => {
  await openFigures(page);
  await setTheme(page, 'Black');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'black');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)');
  expect(await page.locator('meta[name="theme-color"]').getAttribute('content')).toBe('#000000');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'black');
});

test('Clip export offers a Black image theme with a pure black background', async ({ page }) => {
  await importChronicle(page);
  await openChronicle(page);
  await selectWord(page, 'founded', 1);
  await clipSelected(page);
  const sheet = page.getByRole('dialog', { name: /^Export / });
  await sheet.getByRole('radiogroup', { name: 'Image theme' }).getByRole('radio', { name: 'Black' }).click();
  const img = sheet.getByRole('img', { name: 'Clip preview' });
  await expect
    .poll(
      () =>
        img.evaluate(async (el: HTMLImageElement) => {
          await el.decode();
          const c = document.createElement('canvas');
          c.width = el.naturalWidth;
          c.height = el.naturalHeight;
          const ctx = c.getContext('2d')!;
          ctx.drawImage(el, 0, 0);
          return [...ctx.getImageData(2, 2, 1, 1).data.slice(0, 3)];
        }),
      { timeout: 15_000 },
    )
    .toEqual([0, 0, 0]);
});

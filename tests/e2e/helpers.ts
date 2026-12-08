import { expect, type CDPSession, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
export const ATLAS = path.join(FIX, 'atlas.pdf');
export const ATLAS_PAGES = 300;

/** "Owl 2.0.3.9" from package.json's "2.0.3-9", so a version bump needs no test edits. */
const PKG = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
export const OWL_VERSION = `Owl ${PKG.version.replace('-', '.')}`;
/** 12 pages of prose with names, coined terms, running headers and a paragraph across pages 5→6. */
export const CHRONICLE = path.join(FIX, 'chronicle.pdf');

/** Mutable Wikipedia mock: tests flip `mode` / `version` between steps. */
export interface WikiMock {
  mode: 'ok' | '503' | 'offline' | 'hang';
  version: string;
  requests: string[];
}

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify(body),
  });

const ARTICLES: Record<string, { title: string; extract: string; coordinates?: { lat: number; lon: number } }> = {
  Blenheim: { title: 'Blenheim', extract: 'Blenheim is a village in Bavaria, Germany.', coordinates: { lat: 48.63, lon: 10.6 } },
  'Mercury (planet)': { title: 'Mercury (planet)', extract: 'Mercury is the first planet from the Sun.' },
  'Mercury (element)': { title: 'Mercury (element)', extract: 'Mercury is a chemical element.' },
  'Santa Clara': { title: 'Santa Clara, California', extract: 'Santa Clara is a city in California.' },
  Nvidia: { title: 'Nvidia', extract: 'Nvidia is an American technology company.' },
  'Jensen Huang': { title: 'Jensen Huang', extract: 'Jensen Huang is a Taiwanese-American businessman.' },
};

/**
 * Links on mocked disambiguation pages (generator=links). Mercury has none, so it exercises the
 * search fallback. Bangalore's right sense sorts 5th by title: only page-term ranking surfaces it.
 */
const LINKS: Record<string, Array<Record<string, unknown>>> = {
  Bangalore: [
    { title: 'Bangalore (film)', description: '2009 Indian film' },
    { title: 'Bangalore (album)', description: 'Album by a rock band' },
    {
      title: 'Bangalore, Karnataka',
      description: 'Capital of Karnataka, India',
      extract: 'Bangalore is a technology hub with research centres of firms from Tel Aviv to Santa Clara.',
    },
    { title: 'Bangalore (band)', description: 'Indie band' },
    { title: 'Bangalore (ship)', description: 'East Indiaman launched in 1792' },
    { title: 'Bangalore' },
    { title: 'Bangalore (disambiguation)' },
    { title: 'Bangalore Road', pageprops: { disambiguation: '' } },
    { title: 'Bangalore torpedo', missing: true },
  ],
};

/** Routes every Wikipedia/Wikimedia/OSM request: the test environment never hits the network. */
export async function mockWikipedia(page: Page): Promise<WikiMock> {
  const mock: WikiMock = { mode: 'ok', version: 'v1', requests: [] };
  await page.route(/wikipedia\.org/, async (route) => {
    const url = decodeURIComponent(route.request().url());
    mock.requests.push(url);
    if (mock.mode === 'offline') return route.abort('internetdisconnected');
    if (mock.mode === '503') return route.fulfill({ status: 503, body: 'down' });
    if (mock.mode === 'hang') return; // never answers: the app's 8 s timeout must fire
    const summary = /\/page\/summary\/(.+)$/.exec(url);
    if (summary) {
      const title = summary[1].replace(/_/g, ' ');
      if (title === 'Mercury' || title in LINKS) return json(route, { type: 'disambiguation', title, extract: '' });
      const a = ARTICLES[title];
      if (!a) return route.fulfill({ status: 404, body: '{}' });
      return json(route, { type: 'standard', ...a, extract: `${a.extract} (${mock.version})` });
    }
    if (url.includes('generator=links')) {
      const t = /[?&]titles=([^&]+)/.exec(url)?.[1] ?? '';
      return json(route, { query: { pages: LINKS[t] ?? [] } });
    }
    if (url.includes('list=search')) {
      const q = /srsearch=([^&]+)/.exec(url)?.[1] ?? '';
      if (q.toLowerCase().startsWith('bumpgate'))
        return json(route, {
          query: {
            search: [
              {
                title: 'Nvidia',
                sectiontitle: 'Laptop GPU failures',
                snippet: 'packaging defect known as <span class="searchmatch">Bumpgate</span> affected laptop chips',
              },
              { title: 'Dell', snippet: 'computer maker' },
            ],
          },
        });
      const hits = q.toLowerCase().startsWith('mercury')
        ? [
            { title: 'Mercury (planet)', snippet: 'The smallest <b>planet</b>' },
            { title: 'Mercury (element)', snippet: 'Chemical element Hg' },
          ]
        : [];
      return json(route, { query: { search: hits } });
    }
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.route(/upload\.wikimedia\.org|openstreetmap\.org/, (route) => route.abort());
  return mock;
}

export async function importAtlas(page: Page) {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(ATLAS);
  await expect(page.getByRole('button', { name: 'Open Sample Atlas' })).toBeVisible();
}

export async function openAtlas(page: Page) {
  await page.getByRole('button', { name: 'Open Sample Atlas' }).click();
  await expect(page.locator('.textLayer span').first()).toBeAttached();
}

/** Page number shown in the bottom bar. */
export async function currentPage(page: Page) {
  const text = (await page.locator('footer').textContent()) ?? '';
  return Number(/Page (\d+) of/.exec(text)?.[1]);
}

/** The reader hides its bars on page turns; a centre tap brings them back. */
export async function showReaderBars(page: Page) {
  if (await page.locator('header[aria-hidden="false"]').count()) return;
  await page.evaluate(() => {
    const s = document.querySelector('.pdf-scroller')!;
    const r = s.getBoundingClientRect();
    s.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  });
  await expect(page.locator('header[aria-hidden="false"]')).toHaveCount(1);
  // the bars slide in (380ms): wait until they're in place before pressing anything on them
  await page.waitForFunction(() =>
    ['header', 'footer'].every(
      (t) =>
        !document
          .querySelector(t)
          ?.getAnimations()
          .some((a) => a.playState === 'running'),
    ),
  );
}

export async function openSettings(page: Page) {
  const panel = page.getByRole('dialog', { name: 'Reading settings' });
  if (await panel.isVisible()) return panel;
  await showReaderBars(page);
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await expect(panel).toBeVisible();
  return panel;
}

export async function closeSettings(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Reading settings' })).toBeHidden();
}

/** Programmatic text selection on the PDF text layer (what a long-press does on iOS). */
export async function selectWord(page: Page, word: string, pageNum?: number) {
  // 2.7.6.32: after the words are lined up with the print (alignText rebuilds the spans)
  await expect(
    page.locator(`${pageNum ? `.pdf-page[data-page="${pageNum}"] ` : ''}.textLayer[data-aligned]`).first(),
  ).toBeAttached();
  await page.evaluate(
    ([w, n]) => {
      // 2.7.6.32: a span's words may sit in spans of their own (alignText), so offsets go by text node
      const scope = n ? `.pdf-page[data-page="${n}"] .textLayer span:not(.tw)` : '.textLayer span:not(.tw)';
      const span = [...document.querySelectorAll(scope)].find((s) => s.textContent?.includes(w as string))!;
      const i = span.textContent!.indexOf(w as string);
      const r = document.createRange();
      r.setStart(...textAt(span, i));
      r.setEnd(...textAt(span, i + (w as string).length));
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      function textAt(el: Element, off: number): [Node, number] {
        const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let t: Node | null;
        let last: Node = el;
        while ((t = tw.nextNode())) {
          const len = t.textContent!.length;
          if (off <= len) return [t, off];
          off -= len;
          last = t;
        }
        return [last, last.textContent?.length ?? 0];
      }
    },
    [word, pageNum ?? 0],
  );
}

export const selectionText = (page: Page) => page.evaluate(() => getSelection()?.toString() ?? '');

/** Taps the Look up pill (it acts on pointerdown so the selection can't collapse first). */
export async function tapPill(page: Page, word: string) {
  const pill = page.getByRole('button', { name: `Look up ${word}` });
  await expect(pill).toBeVisible();
  await pill.dispatchEvent('pointerdown');
  return page.getByRole('dialog', { name: 'Lookup' });
}

const SCRUBBER = '.scrubber';
const scrubValue = async (page: Page) => Number(await page.locator(SCRUBBER).getAttribute('aria-valuenow'));
const scrubX = async (page: Page) => {
  const box = (await page.locator(SCRUBBER).boundingBox())!;
  const max = Number(await page.locator(SCRUBBER).getAttribute('aria-valuemax'));
  return { box, x: (n: number) => box.x + 9 + ((n - 1) / (max - 1)) * (box.width - 18) }; // 18 px knob (2.1.3.5)
};

/** Drags the scrubber from its current value to `target`, sampling the preview card on the way. */
export async function dragScrubber(page: Page, target: number, steps = 30) {
  const { box, x } = await scrubX(page);
  const from = await scrubValue(page);
  const y = box.y + box.height / 2;
  await page.mouse.move(x(from), y);
  await page.mouse.down();
  const previewed = new Set<string>();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x(from + ((target - from) * i) / steps), y);
    await page.waitForTimeout(20);
    const p = await page.locator('.scrub-card-page').getAttribute('data-page');
    if (p) previewed.add(p);
  }
  return {
    previewed,
    release: async () => {
      await page.mouse.up();
    },
  };
}

/** 2.1.3.3: press the scrubber at page `n` (walking onto it by fractions of a pixel when a pixel is more than a page), let go. */
export async function scrubTo(page: Page, n: number) {
  const { box, x } = await scrubX(page);
  let px = x(n);
  const y = box.y + box.height / 2;
  // nothing on top of it (a sheet still sliding away)
  await expect.poll(() => page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.scrubber'), [px, y])).toBe(true);
  await page.mouse.move(px, y);
  await page.mouse.down();
  const max = Number(await page.locator('.scrubber').getAttribute('aria-valuemax'));
  const pxPerPage = (box.width - 18) / Math.max(1, max - 1);
  for (let i = 0; i < 12; i++) {
    const v = await scrubValue(page);
    if (v === n) break;
    px += (n - v) * pxPerPage;
    await page.mouse.move(px, y);
  }
  expect(await scrubValue(page)).toBe(n);
  await page.mouse.up();
}

export async function importChronicle(page: Page) {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(CHRONICLE);
  await expect(page.getByRole('button', { name: 'Open The Chip Chronicle' })).toBeVisible();
}

export async function openChronicle(page: Page) {
  await page.getByRole('button', { name: 'Open The Chip Chronicle' }).click();
  await expect(page.locator('.textLayer span').first()).toBeAttached();
}

/** Jumps with the scrubber, as a reader would. */
export async function goToPage(page: Page, n: number) {
  await showReaderBars(page);
  await scrubTo(page, n);
  await expect.poll(() => currentPage(page)).toBe(n);
  await expect(page.locator(`.pdf-page[data-page="${n}"] .textLayer span`).first()).toBeAttached();
  // 2.7.6.32: and its words lined up with the print (alignText), which rebuilds the spans
  await expect(page.locator(`.pdf-page[data-page="${n}"] .textLayer[data-aligned]`)).toBeAttached();
}

/** 2.0.3: the top bar's Clip button clips what's selected (the Clip pill is gone). */
export async function clipSelected(page: Page) {
  if (!(await page.locator('header[aria-hidden="false"]').count())) {
    // a tap over a selection only dismisses it, so bring the bars up with the selection set aside
    await page.evaluate(() => {
      const w = window as unknown as { __kept?: Range };
      w.__kept = getSelection()!.getRangeAt(0);
      getSelection()!.removeAllRanges();
    });
    await page.waitForTimeout(550); // taps within 500 ms of a selection only dismiss it
    await showReaderBars(page);
    await page.evaluate(() => {
      getSelection()!.addRange((window as unknown as { __kept: Range }).__kept);
      document.dispatchEvent(new Event('selectionchange'));
    });
  }
  await page.getByRole('button', { name: 'Clip passage' }).click();
}

/** Portrait iPhone insets, which Chromium doesn't have: env() in the app's CSS is rewritten. */
export const INSET_TOP = 59;
export const INSET_BOTTOM = 34;
export async function withPortraitInsets(page: Page) {
  await page.route(/\/assets\/.*\.css$/, async (route) => {
    const res = await route.fetch();
    const css = (await res.text())
      .replace(/env\(safe-area-inset-top\)/g, `${INSET_TOP}px`)
      .replace(/env\(safe-area-inset-bottom\)/g, `${INSET_BOTTOM}px`)
      .replace(/env\(safe-area-inset-(left|right)\)/g, '0px');
    await route.fulfill({ response: res, body: css });
  });
}

/** A gallery wall hung at rest (out of sight, not painted) is still in the page; this is the one in use. */
export const OPEN_WALL = ".gallery:not([data-standby='rest'])";

/** Waits for Spread's first page to be laid out. */
export async function spreadReady(page: Page) {
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
}

/** Opens `file` (a fixture's name or a path) in Spread, in `theme` unless settings are already saved. */
export async function openInSpread(page: Page, file: string, theme = 'light') {
  await page.addInitScript((t) => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: t, readingMode: 'spread', textSize: 2 }));
  }, theme);
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(path.isAbsolute(file) ? file : path.join(FIX, file));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await spreadReady(page);
}

/** Two fingers `d` px apart, centred on the screen at y 420. */
export const fingers = (d: number) => [
  { x: 196 - d / 2, y: 420, id: 0 },
  { x: 196 + d / 2, y: 420, id: 1 },
];
/** Moves two fingers that are down from `from` to `to` px apart in `steps` (Chromium's touch input). */
export async function closeFingers(cdp: CDPSession, page: Page, from: number, to: number, steps: number, wait = 20) {
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(from + ((to - from) * i) / steps) });
    await page.waitForTimeout(wait);
  }
}
/** A whole two-finger pinch from `from` to `to` px apart. */
export async function pinch(page: Page, from: number, to: number, steps = 12, wait = 20) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(from) });
  await closeFingers(cdp, page, from, to, steps, wait);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

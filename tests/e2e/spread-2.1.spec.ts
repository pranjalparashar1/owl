import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2.1 Spread mode: the text set as book pages, turned sideways. */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function openInSpread(page: Page, file: string) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('owl.settings.v1'))
      localStorage.setItem('owl.settings.v1', JSON.stringify({ theme: 'light', readingMode: 'spread', textSize: 2 }));
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(path.join(FIX, file));
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(page.locator('.sp-flow > *').first()).toBeAttached();
  await page.waitForFunction(() => !document.querySelector('.sp-view[data-busy]'));
}

/** The words on the book page on screen (laid out inside its section's kept pages). */
const words = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll('.sp-flow p, .sp-flow h2, .sp-flow h3, .sp-flow h4')) {
      const sec = el.closest('.sp-sec')!.getBoundingClientRect();
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
        const re = /\S+/g;
        let m;
        while ((m = re.exec(t.data))) {
          const rg = document.createRange();
          rg.setStart(t, m.index);
          rg.setEnd(t, m.index + 1);
          const r = rg.getClientRects()[0];
          if (r && r.left >= 0 && r.left < innerWidth && r.left >= sec.left && r.right <= sec.right + 1)
            out.push(m[0].replace(/\u00ad/g, '')); // 2.1.2.1: soft hyphens
        }
      }
    }
    return out;
  });
const turn = async (page: Page, dir: 1 | -1) => {
  await page.mouse.click(dir > 0 ? 360 : 30, 420);
  await page.waitForTimeout(450);
};

test('Spread sets the novel as full book pages that carry on across PDF pages', { tag: '@smoke' }, async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  const first = await words(page);
  expect(first.slice(0, 4).join(' ')).toBe('Chapter 1: The Ferry');
  // the running head ("The Salt Road") and the page number are gone
  expect(first).not.toContain('Salt');
  const seen: string[][] = [first];
  for (let i = 0; i < 14; i++) {
    await turn(page, 1);
    seen.push(await words(page));
  }
  // every page but a chapter's last is full (no half-empty pages at PDF page breaks)
  const counts = seen.map((w) => w.length);
  expect(counts.filter((n) => n < 90).length).toBeLessThanOrEqual(2); // Literata (2.1.0.2) sets ~95–130 words a page
  // page 1's last paragraph runs on into page 2 within one paragraph (no break, no hyphen)
  const text = seen.flat().join(' ');
  expect(text).toContain('let herself forget why they had come.');
  // and back again lands on the same pages
  for (let i = 0; i < 14; i++) await turn(page, -1);
  expect(await words(page)).toEqual(first);
});

test('a paper keeps its figures and table as pictures and its two columns in order', async ({ page }) => {
  await openInSpread(page, 'paper.pdf');
  // three crops: the diagram, the photo and the table
  for (let i = 0; i < 12 && (await page.locator('figure.sp-fig').count()) < 3; i++) await turn(page, 1);
  await expect(page.locator('figure.sp-fig')).toHaveCount(3);
  await expect(page.locator('figure.sp-fig canvas').first()).toBeAttached();
  const heads = await page.locator('.sp-flow h4').allTextContents();
  expect(heads.slice(0, 3)).toEqual(['1 Introduction', '2 Related Work', '3 Method']);
});

test('a scan is trimmed into strips, and switching modes keeps the spot', async ({ page }) => {
  await openInSpread(page, 'scan.pdf');
  await expect(page.locator('figure.sp-scan').first()).toBeAttached();
  await turn(page, 1);
  await turn(page, 1);
  // to Classic and back: the same book page
  const before = await page.evaluate(
    () => (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread.screen.current,
  );
  await page.mouse.click(195, 420);
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await page.getByRole('radio', { name: 'Classic' }).click();
  await expect(page.locator('.pdf-page').first()).toBeAttached();
  await expect(page.locator('footer')).toContainText(/Page [23] of 3/);
  if (!(await page.locator('footer[aria-hidden="false"]').count()))
    await page.evaluate(() => {
      const s = document.querySelector('.pdf-scroller')!;
      s.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 195, clientY: 420 }));
    });
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await page.getByRole('radio', { name: 'Spread' }).click();
  await page.waitForFunction(() => !!document.querySelector('.sp-sec') && !document.querySelector('.sp-view[data-busy]'));
  const after = await page.evaluate(
    () => (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread.screen.current,
  );
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
});

test('2.1.0.1: letters lost to ligatures come back, and a compound keeps its hyphen', async ({ page }) => {
  await openInSpread(page, 'ligatures.pdf');
  const text = (await words(page)).join(' ');
  expect(text).toContain('his financial manager');
  expect(text).toContain('self-serving man, fled the office.');
  // 2.1.0.2: an ft glyph pdf.js reads as a space
  expect(text).toContain('He left after an hour, as he often did.');
  // 2.1.1.1: text re-placed mid-word before a ligature stays one word ("re flected" before)
  expect(text).toContain('It reflected the light.');
});

test('2.1.0.2: a quick swipe lands on the next page, never stuck partway', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, x: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 420, id: 1 }] });
  const landed = () =>
    page.evaluate(() => {
      const t = document.querySelector('.sp-track') as HTMLElement;
      const at = new DOMMatrix(getComputedStyle(t).transform).m41;
      const g = (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread;
      return { at: Math.round(at), want: -g.screen.current * innerWidth };
    });
  for (let i = 0; i < 4; i++) {
    // the finger lifts in the same frame as its last move, before the drag frame is drawn
    await touch('touchStart', 330);
    for (let x = 300; x > 180; x -= 30) await touch('touchMove', x);
    await Promise.all([touch('touchMove', 150), touch('touchEnd', 150)]);
    await page.waitForTimeout(600);
    const { at, want } = await landed();
    expect(at).toBe(want);
    expect(want).toBeLessThan(0);
  }
});

test('2.1.2.1: a chapter opening keeps its number, rule, subtitle, Th heading and inline picture', async ({ page }) => {
  await openInSpread(page, 'chapter.pdf');
  const got = await page.evaluate(() => {
    const flow = document.querySelector('.sp-flow')!;
    const t = (sel: string) => flow.querySelector(sel)?.textContent?.replace(/\u00ad/g, '') ?? null;
    const sub = flow.querySelector<HTMLElement>('.sp-sub');
    const h = [...flow.querySelectorAll<HTMLElement>('.sp-h')].map((e) => e.textContent);
    const p = [...flow.querySelectorAll<HTMLElement>('p.sp-p')].map((e) => e.textContent!.replace(/\u00ad/g, ''));
    return {
      num: t('.sp-num'),
      rule: !!flow.querySelector('.sp-num.sp-rule'),
      sub: t('.sp-sub'),
      subAlign: sub ? getComputedStyle(sub).textAlign : null,
      subItalic: sub ? getComputedStyle(sub.querySelector('i') ?? sub).fontStyle : null,
      h,
      p,
      inl: flow.querySelectorAll('figure.sp-inl').length,
      inlDrawn: flow.querySelectorAll('figure.sp-inl canvas').length,
      shy: p.length > 0 && [...flow.querySelectorAll('p.sp-p')].some((e) => e.textContent!.includes('\u00ad')),
    };
  });
  expect(got.num).toBe('12');
  expect(got.rule).toBe(true);
  expect(got.sub).toBe('Lisbon, fall 2019');
  expect(got.subAlign).toBe('center');
  expect(got.subItalic).toBe('italic');
  expect(got.h).toContain('Rain and Sun');
  // the Th glyph gave no text: "e plan" before
  expect(got.h, JSON.stringify(got)).toContain('The plan');
  // the emoji stays in the line and the closing quote stays with its paragraph
  expect(got.inl, JSON.stringify(got)).toBe(1); // the two touch: one picture of both
  expect(got.p.some((s) => /dock\.’\ufffc?\s*\.”$/.test(s.replace(/\ufffc/g, '')))).toBe(true);
  expect(got.p.some((s) => /^\.”/.test(s))).toBe(false);
  // 2.1.2.2: a compound's line-end hyphen stays after a name; an ordinary break still joins
  expect(got.p.some((s) => s.includes('the Lisbon-bound ferry'))).toBe(true);
  expect(got.p.some((s) => s.includes('the weather forecast changed'))).toBe(true);
  // English body text gets soft hyphens, so justified lines needn't open wide gaps
  expect(got.shy).toBe(true);
  await expect.poll(() => page.locator('figure.sp-inl canvas').count()).toBe(1);
});

test('2.1.2.3: the book’s own words keep a compound’s hyphen and join a broken word, across pages too', async ({ page }) => {
  await openInSpread(page, 'vocab.pdf');
  const text = () =>
    page.evaluate(() => [...document.querySelectorAll('.sp-flow p')].map((p) => p.textContent!.replace(/­/g, '')).join(' '));
  // the words arrive in the background, then the pages are laid out again
  await expect.poll(text, { timeout: 15000 }).toMatch(/the Kestrel-deal \w+.*the harbour \w+/);
  const t = await text();
  expect(t).toMatch(/the lanterns \w+/); // across a page break: joined
  expect(t).toMatch(/the Kestrel-deal \w+.*the Kestrel-deal \w+/); // across a page break: kept
  expect(t).not.toMatch(/Kestreldeal|har-bour|lan-terns/);
});

test('2.1.2.8: touching a word takes its soft hyphens out, so a long press selects all of it', async ({ page }) => {
  await openInSpread(page, 'chapter.pdf');
  // 2.1.3.15: the chapter's opening sinks down its page, so the word is on the next page
  await turn(page, 1);
  const got = await page.evaluate(async () => {
    // the text node holding "photograph", soft-hyphenated (pho-to-graph)
    const w = document.createTreeWalker(document.querySelector('.sp-flow')!, NodeFilter.SHOW_TEXT);
    let node: Text | null = null;
    for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null)
      if (t.data.replace(/\u00ad/g, '').includes('photograph')) node = t;
    if (!node) return 'no node';
    const at = node.data.search(/p\u00ad?h\u00ad?o\u00ad?t\u00ad?o/);
    const before = node.data.slice(at, at + 13);
    const r = document.createRange();
    r.setStart(node, at + 1);
    r.setEnd(node, at + 2);
    const box = r.getClientRects()[0];
    const view = document.querySelector<HTMLElement>('.sp-view')!;
    view.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        isPrimary: true,
        clientX: box.left + 1,
        clientY: box.top + box.height / 2,
      }),
    );
    return { shy: before.includes('\u00ad'), after: node.data.slice(at, at + 10) };
  });
  expect(got).toEqual({ shy: true, after: 'photograph' });
});

test('2.1.2.9: a paragraph running on to the next book page is cut there, every line kept', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  const got = await page.evaluate(() => {
    const flow = document.querySelector<HTMLElement>('.sp-flow')!;
    const h = flow.getBoundingClientRect();
    const pitch = parseFloat(flow.style.columnWidth) + parseFloat(flow.style.columnGap);
    const col = (r: DOMRect) => Math.floor((r.left - h.left + 1) / pitch);
    const spans = [...flow.querySelectorAll('p')].filter((p) => {
      const rs = [...p.getClientRects()].filter((r) => r.width > 0);
      return rs.length && col(rs[0]) !== col(rs[rs.length - 1]);
    }).length;
    // each continuation starts its page, at the top
    const cont = [...flow.querySelectorAll<HTMLElement>('p.sp-cont')].map((p) => p.getClientRects()[0].top - h.top);
    return { spans, cont: cont.length, tops: cont.every((t) => t < 2) };
  });
  expect(got.spans).toBe(0);
  expect(got.cont).toBeGreaterThan(0);
  expect(got.tops).toBe(true);
});

test('2.1.3.6: captions stay small and centred with their pictures, watermarks go, subheadings keep their text', async ({
  page,
}) => {
  await openInSpread(page, 'captions.pdf');
  const all = () => page.evaluate(() => document.querySelector('.sp-view')!.textContent!.replace(/­/g, ''));
  // the book's sizes and repeated lines arrive in the background, then the pages are laid out again
  await expect.poll(async () => (await all()).includes('OceanofPDF'), { timeout: 15000 }).toBe(false);
  // 2.1.3.14: a page of nothing but the stamp is empty, not a picture of the stamp
  expect(await page.locator('figure.sp-scan').count()).toBe(0);
  const caps = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.sp-cap')].map((e) => {
        const r = e.getBoundingClientRect();
        return { t: e.textContent!.replace(/­/g, ''), on: r.left >= 0 && r.right <= innerWidth + 1 };
      }),
    );
  for (let i = 0; i < 30 && !(await caps()).some((c) => c.on && /Optimus’s hand/.test(c.t)); i++) await turn(page, 1);
  const got = await page.evaluate(() => {
    const flow = [...document.querySelectorAll<HTMLElement>('.sp-flow')].find((f) => f.querySelector('.sp-cap'))!;
    const h = flow.getBoundingClientRect();
    const pitch = parseFloat(flow.style.columnWidth) + parseFloat(flow.style.columnGap);
    const col = (r: DOMRect) => Math.floor((r.left - h.left + 1) / pitch);
    const caps = [...flow.querySelectorAll<HTMLElement>('.sp-cap')];
    const body = flow.querySelector<HTMLElement>('p.sp-p')!;
    return {
      caps: caps.map((c) => ({
        t: c.textContent!.replace(/­/g, ''),
        centred: getComputedStyle(c).textAlign === 'center',
        smaller: parseFloat(getComputedStyle(c).fontSize) < parseFloat(getComputedStyle(body).fontSize),
        withFig:
          c.previousElementSibling?.tagName === 'FIGURE' &&
          col(c.previousElementSibling.getClientRects()[0]) === col(c.getClientRects()[0]),
      })),
      // the two pictures, smaller than the column: both on one page with their captions
      figs: [...flow.querySelectorAll<HTMLElement>('figure.sp-fig')].map((f) => col(f.getClientRects()[0])),
    };
  });
  expect(got.caps.map((c) => c.t)).toEqual([
    'A slide showing components of Optimus’s hand',
    'The robot making a heart, the logo for AI Day 2',
  ]);
  for (const c of got.caps) expect(c, JSON.stringify(got)).toMatchObject({ centred: true, smaller: true, withFig: true });
  // the two pictures with their captions: on one page, or (2.1.3.15, the chapter's opening page
  // sunk a fifth) the second on the page after
  const figPages = [...new Set(got.figs)];
  expect(figPages.length <= 2 && figPages[figPages.length - 1] - figPages[0] <= 1, JSON.stringify(got)).toBe(true);
  // every subheading shares its page with its text's first two lines
  const subs = await page.evaluate(() => {
    const out: Array<{ t: string; tag: string; ok: boolean }> = [];
    for (const flow of document.querySelectorAll<HTMLElement>('.sp-flow')) {
      const h = flow.getBoundingClientRect();
      const pitch = parseFloat(flow.style.columnWidth) + parseFloat(flow.style.columnGap);
      const col = (r: DOMRect) => Math.floor((r.left - h.left + 1) / pitch);
      for (const el of flow.querySelectorAll<HTMLElement>('h4.sp-h')) {
        const next = el.nextElementSibling!;
        const rg = document.createRange();
        rg.selectNodeContents(next);
        const lines = [...rg.getClientRects()].filter((r) => r.width > 0);
        const second = lines.find((r) => Math.abs(r.top - lines[0].top) > 2 || col(r) !== col(lines[0])) ?? lines[0];
        out.push({
          t: el.textContent!,
          tag: el.tagName,
          ok: col(el.getClientRects()[0]) === col(lines[0]) && col(lines[0]) === col(second),
        });
      }
    }
    return out;
  });
  expect(subs.map((s) => s.t)).toEqual(expect.arrayContaining(['Human touch', 'The first grip']));
  for (const s of subs) expect(s, JSON.stringify(subs)).toMatchObject({ ok: true });
});

test('only the outer quarter of the page turns it; a tap a little further in shows the bars (2.1.3.11)', async ({ page }) => {
  await openInSpread(page, 'novel.pdf');
  const screen = () =>
    page.evaluate(() => (window as unknown as { __owlSpread: { screen: { current: number } } }).__owlSpread.screen.current);
  const at = await screen();
  const bars = await page.locator('footer[aria-hidden="false"]').count();
  await page.mouse.click(390 * 0.28, 420); // inside the old 30% zone
  await page.waitForTimeout(500);
  expect(await screen()).toBe(at);
  expect(await page.locator('footer[aria-hidden="false"]').count()).toBe(bars ? 0 : 1);
  await page.mouse.click(390 * 0.77, 420); // inside the quarter
  await expect.poll(screen).toBe(at + 1);
});

test('2.2.9.12: a word hyphenated across a page edge moves whole, so no paragraph runs over a page', async ({ page }) => {
  // at 380 px the cut falls in "be-cause"; the letter after the hyphen also has a box for the hyphen
  await page.setViewportSize({ width: 380, height: 664 });
  await openInSpread(page, 'novel.pdf');
  const got = await page.evaluate(() => {
    const flow = document.querySelector<HTMLElement>('.sp-flow')!;
    const h = flow.getBoundingClientRect();
    const pitch = parseFloat(flow.style.columnWidth) + parseFloat(flow.style.columnGap);
    const col = (r: DOMRect) => Math.floor((r.left - h.left + 1) / pitch);
    const spans = [...flow.querySelectorAll('p')].filter((p) => {
      const rs = [...p.getClientRects()].filter((r) => r.width > 0);
      return rs.length && col(rs[0]) !== col(rs[rs.length - 1]);
    }).length;
    const cut = [...flow.querySelectorAll('p.sp-split')].some(
      (p) => /\p{L}$/u.test(p.textContent!) && /^\p{L}/u.test(p.nextElementSibling?.textContent ?? ''),
    );
    return { spans, cut };
  });
  expect(got).toEqual({ spans: 0, cut: false });
});

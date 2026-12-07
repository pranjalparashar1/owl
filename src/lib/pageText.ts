import type { PDFPageProxy } from './pdfjs';
import { LIGS, UNKNOWN, repairText } from '../features/spread/ligatures';
import { pageTextFromItems } from './terms';

const LIG_CHAR = new RegExp(`[${Object.keys(LIGS).join('')}]`);

/**
 * 2.7.6.32: a page's text with the letters the PDF lost put back, as Spread reads them (2.1.0.x).
 * Many ebook PDFs give a ligature glyph (fl, fi, ff, ffi, Th) no text, so the raw text read
 * "Musk ew to New York" for "flew" in Perch's So far. The operator list is only read for a page
 * that has such a hole.
 */
export async function readPageText(page: PDFPageProxy): Promise<string> {
  const tc = await page.getTextContent();
  const items = tc.items.filter((it): it is Extract<typeof it, { str: string }> => 'str' in it);
  const strs = items.map((it) => it.str);
  const touching = items.map((it, i) => i > 0 && touches(items[i - 1], it));
  if (!strs.some((s) => UNKNOWN.test(s) || LIG_CHAR.test(s))) return pageTextFromItems(items, touching);
  const ops = await page.getOperatorList().catch(() => null);
  const fixed = repairText(strs, ops);
  return pageTextFromItems(
    items.map((it, i) => ({ str: fixed.strs[i], hasEOL: it.hasEOL })),
    touching.map((t, i) => t || !!fixed.join[i]),
  );
}

/** An item that starts where the one before it ends, on its line: the same word carries on
 * (a heading set as "Street" "fi" "ght" read "Street fi ght"). */
function touches(a: { transform: number[]; width: number; str: string }, b: { transform: number[]; str: string }): boolean {
  const [, , , d, x0, y0] = a.transform;
  const [, , , , x1, y1] = b.transform;
  const size = Math.abs(d) || 1;
  return !!a.str && !/\s$/.test(a.str) && Math.abs(y1 - y0) < size * 0.3 && Math.abs(x1 - (x0 + a.width)) < size * 0.12;
}

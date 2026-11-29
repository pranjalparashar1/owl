import type { PDFDocumentProxy } from './pdfjs';
import type { OutlineItem } from '../components/readerTypes';

/** Flattens the PDF outline to the chapters a reader would pick from (two levels deep). */
export async function readOutline(doc: PDFDocumentProxy): Promise<OutlineItem[]> {
  const outline = await doc.getOutline().catch(() => null);
  if (!outline?.length) return [];
  const out: OutlineItem[] = [];
  const walk = async (items: typeof outline, depth: number) => {
    for (const it of items) {
      let page = 0;
      try {
        const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest;
        const ref = dest?.[0];
        if (ref && typeof ref === 'object') page = (await doc.getPageIndex(ref)) + 1;
        else if (typeof ref === 'number') page = ref + 1;
      } catch {
        /* unresolvable entry */
      }
      const title = it.title?.trim();
      if (page && title) out.push({ title, page, depth });
      if (depth < 1 && it.items?.length) await walk(it.items, depth + 1);
    }
  };
  await walk(outline, 0);
  return out;
}

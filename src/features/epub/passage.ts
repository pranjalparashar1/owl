/**
 * 2.5: a clipped passage of an EPUB as Export's text blocks (headings, paragraphs, list items),
 * cut from the book's own blocks. An EPUB's ClipRange is a page and a fraction of its characters
 * (see epub.ts), so the cut lands on the exact character, not a whole paragraph.
 */
import type { ClipRange } from '../../types';
import type { PageFlow, Run } from '../spread/extract';
import type { Block } from '../clip/text';

const WORD = /[\p{L}\p{N}'’]/u;
const textOf = (runs: Run[]) => runs.map((r) => r.t).join('');

/** The character of a block a fraction of its page falls on. */
const charAt = (y0: number, y1: number, len: number, y: number) =>
  Math.max(0, Math.min(len, Math.round(((y - y0) / Math.max(1e-9, y1 - y0)) * len)));

function md(runs: Run[]): string {
  let out = '';
  for (const r of runs) {
    const core = r.t.trim();
    if (!core || r.sup) {
      out += r.sup ? '' : r.t;
      continue;
    }
    const lead = r.t.match(/^\s*/)![0];
    const trail = r.t.match(/\s*$/)![0];
    out += lead + (r.b && r.i ? `***${core}***` : r.b ? `**${core}**` : r.i ? `*${core}*` : core) + trail;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function slice(runs: Run[], c0: number, c1: number): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const r of runs) {
    const a = Math.max(c0, at);
    const b = Math.min(c1, at + r.t.length);
    if (b > a) out.push({ ...r, t: r.t.slice(a - at, b - at) });
    at += r.t.length;
  }
  return out;
}

export function epubPassage(flows: PageFlow[], range: ClipRange): Block[] {
  const out: Block[] = [];
  const { start, end } = range;
  for (let n = start.page; n <= end.page; n++) {
    const flow = flows[n - 1];
    if (!flow) continue;
    for (const b of flow.blocks) {
      if (b.k === 'fig' || b.k === 'note') continue;
      const text = textOf(b.runs);
      const len = text.length;
      // whole words: a cut never starts or ends inside one
      let c0 = n === start.page ? charAt(b.y0, b.y1, len, start.y) : 0;
      let c1 = n === end.page ? charAt(b.y0, b.y1, len, end.y) : len;
      while (c0 > 0 && WORD.test(text[c0 - 1]) && WORD.test(text[c0])) c0--;
      while (c1 < len && c1 > 0 && WORD.test(text[c1 - 1]) && WORD.test(text[c1])) c1++;
      if (c1 <= c0) continue;
      const runs = slice(b.runs, c0, c1);
      const plain = textOf(runs).replace(/\s+/g, ' ').trim();
      if (!plain) continue;
      const item = /^(•|\d+\.)\s/.test(plain);
      const mdText = md(runs).replace(/^\u2022\s/, '- ');
      const last = out[out.length - 1];
      // a line of verse after a <br> joins the line before it, the way verse is quoted
      if (b.k === 'p' && b.line && last && last.kind === 'para') {
        last.md += ` / ${mdText}`;
        last.plain += ` / ${plain}`;
        continue;
      }
      out.push({ kind: b.k === 'h' ? 'heading' : item ? 'item' : 'para', md: mdText, plain: plain.replace(/^\u2022\s/, '') });
    }
  }
  return out;
}

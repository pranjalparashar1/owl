/** Regenerates vocab.pdf (2.1.2.3): ten pages of plain prose, enough words (3000+) for Spread to
 * learn the book's own words. Page 8 breaks the compound "Kestrel-deal" at a line end (no other
 * "Kestrel" on that page, so the page alone can't tell) and the word "har-|bour"; page 8 ends
 * "lan-" and page 9 starts "terns"; page 9 ends "Kestrel-" and page 10 starts "deal".
 * Usage: node tests/e2e/fixtures/make-vocab.mjs */
import fs from 'node:fs';
import { PDFDocument, StandardFonts, setWordSpacing } from 'pdf-lib';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.TimesRoman);
const SIZE = 11;
const LEAD = 14;
const L = 40;
const MAXW = 300;
const POOL =
  'the boat crew rowed out past the reef while gulls circled over the grey water and the old pier creaked under ropes and nets left to dry in a thin wind that smelled of salt tar and bread from the bakery on the hill above the town where lamps were coming on one by one'.split(
    ' ',
  );
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed / 2147483648);
const filler = (n, extra = []) => {
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i % 40 === 5 && extra.length) out.push(extra[(i / 40) | 0 % extra.length] ?? extra[0]);
    out.push(POOL[Math.floor(rnd() * POOL.length)]);
  }
  return out;
};
/** Greedy lines from words; `forced` breaks: [word index, left part, right part]. */
function fill(words) {
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (w === '\n') {
      lines.push(cur);
      cur = '';
      continue;
    }
    const next = cur ? cur + ' ' + w : w;
    if (font.widthOfTextAtSize(next, SIZE) > MAXW) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
const pageOf = (lines, indentFirst) => {
  const page = doc.addPage([380, 560]);
  // justified, like a book: every line but a paragraph's last runs to the right margin
  lines.forEach((t, i) => {
    const x = L + (i === 0 && indentFirst ? 14 : 0);
    const gaps = (t.match(/ /g) ?? []).length;
    const short = /end\.$/.test(t);
    const tw = short || !gaps ? 0 : (L + MAXW - x - font.widthOfTextAtSize(t, SIZE)) / gaps;
    page.pushOperators(setWordSpacing(tw));
    page.drawText(t, { x, y: 520 - i * LEAD, size: SIZE, font });
  });
};
// pages 1-7: prose that sets Kestrel, deal, harbour and lanterns whole
for (let p = 0; p < 7; p++) pageOf(fill(filler(330, ['Kestrel', 'deal', 'harbour', 'lanterns'])).slice(0, 34), true);
// page 8: the forced breaks sit at line ends, each line otherwise full
const fullLine = (ending) => {
  // as full as the greedy lines, so it reads as the same paragraph
  const ws = [];
  const next = () => POOL[ws.length % POOL.length];
  while (font.widthOfTextAtSize([...ws, next(), ending].join(' '), SIZE) <= MAXW) ws.push(next());
  return [...ws, ending].join(' ');
};
const p8 = [
  ...fill(filler(120)).slice(0, 6),
  fullLine('the Kestrel-'),
  'deal ' + fill(filler(60))[0].split(' ').slice(1).join(' '),
  ...fill(filler(80)).slice(0, 4),
  fullLine('the har-'),
  'bour ' + fill(filler(60))[0].split(' ').slice(1).join(' '),
  ...fill(filler(200)).slice(0, 15),
  fullLine('the lan-'),
];
pageOf(p8, true);
const p9 = ['terns ' + fill(filler(60))[0].split(' ').slice(1).join(' '), ...fill(filler(300)).slice(0, 30), fullLine('the Kestrel-')];
pageOf(p9, false);
pageOf(['deal ' + fill(filler(60))[0].split(' ').slice(1).join(' '), ...fill(filler(300)).slice(0, 25), 'and that was the end.'], false);
fs.writeFileSync(new URL('./vocab.pdf', import.meta.url), await doc.save());

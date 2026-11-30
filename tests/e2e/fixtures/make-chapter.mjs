/** Regenerates chapter.pdf (2.1.2.1): a chapter opening the way trade ebooks set one: a number
 * with a short rule under it, the title, an italic subtitle, an italic section heading whose "Th"
 * glyph has no text (ToUnicode gives a private-use code), and a paragraph with a small picture in
 * the line (an emoji in a quoted message) before its closing quote.
 * Usage: node tests/e2e/fixtures/make-chapter.mjs */
import fs from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const doc = await PDFDocument.create();
const roman = await doc.embedFont(StandardFonts.TimesRoman);
const italic = await doc.embedFont(StandardFonts.TimesRomanItalic);
const W = 360;
const H = 560;
const L = 36;
const R = W - 36;
const esc = (s) =>
  s
    .replace(/[\\()]/g, (c) => '\\' + c)
    .replace(/‘/g, '\\221')
    .replace(/’/g, '\\222')
    .replace(/“/g, '\\223')
    .replace(/”/g, '\\224')
    .replace(/–/g, '\\226');
let c = '';
const text = (font, size, x, y, s) => (c += `BT /${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${esc(s)}) Tj ET\n`);
const centre = (font, f, size, y, s) => text(font, size, (W - f.widthOfTextAtSize(s, size)) / 2, y, s);

centre('F1', roman, 16, 480, '12');
c += `0 0 0 RG 0.6 w ${W / 2 - 14} 470 m ${W / 2 + 14} 470 l S\n`;
centre('F1', roman, 22, 440, 'Rain and Sun');
centre('F2', italic, 14, 416, 'Lisbon, fall 2019');
// the heading: glyph 1 is a Th ligature, ToUnicode gives U+E002
c += `BT /F3 13 Tf ${L} 380 Td (\\001e plan) Tj ET\n`;

const body = [
  'The crew had argued about the route for most of the week',
  'and nobody wanted to give way. When the weather fore-',
  'cast changed on Thursday, the captain sent a message to',
  'everyone on the list and asked for a final answer by noon.',
  'Most replied within the hour. Some wrote long notes about',
  'tides and harbour fees, and one simply sent a photograph',
  'of the sky over the river, which settled nothing at all.',
];
let y = 362;
body.forEach((s, i) => {
  text('F1', 11, i === 0 ? L : L, y, s);
  y -= 14;
});
// a new paragraph (indented) whose quoted message ends with a picture, then the closing quote
const p2 = ['“Nobody likes the rain,” she said. “But my sister wrote', 'back to me, ‘Fine by me, see you at the dock.’'];
text('F1', 11, L + 14, y, p2[0]);
y -= 14;
text('F1', 11, L, y, p2[1]);
const x1 = L + roman.widthOfTextAtSize(p2[1], 11);
c += `q 10 0 0 10 ${(x1 + 1).toFixed(2)} ${(y - 1.5).toFixed(2)} cm /Im1 Do Q\n`;
c += `q 10 0 0 10 ${(x1 + 11.5).toFixed(2)} ${(y - 1.5).toFixed(2)} cm /Im1 Do Q\n`;
text('F1', 11, x1 + 23, y, '.”');
y -= 14;
// 2.1.2.2: a compound broken at its hyphen after a name the page sets whole (Lisbon-|bound)
const p3 = ['The boats left at dawn the next day to meet the Lisbon-', 'bound ferry, with the wind behind them and the harbour', 'still asleep.'];
text('F1', 11, L + 14, y, p3[0]);
y -= 14;
text('F1', 11, L, y, p3[1]);
y -= 14;
text('F1', 11, L, y, p3[2]);
y -= 14;
void R;

// raw PDF: F1 Times-Roman, F2 Times-Italic, F3 Times-Italic with the Th glyph at code 1
const ws = (f) =>
  Array.from({ length: 255 }, (_, i) => {
    try {
      return Math.round(f.widthOfTextAtSize(String.fromCharCode(i + 1 < 32 || i + 1 > 126 ? 32 : i + 1), 1000));
    } catch {
      return 500;
    }
  });
const iw = ws(italic);
iw[0] = 1000; // T + h
const cm = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <E002> endbfchar endcmap CMapName currentdict /CMap defineresource pop end end';
const img = 'ffd23cffd23c3c2814ffd23c';
const objs = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >> /XObject << /Im1 9 0 R >> >> /Contents 4 0 R >>`,
  `<< /Length ${c.length} >>\nstream\n${c}\nendstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic /Encoding /WinAnsiEncoding >>',
  `<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /T_h] >> /FirstChar 1 /LastChar 255 /Widths [${iw.join(' ')}] /ToUnicode 8 0 R >>`,
  `<< /Length ${cm.length} >>\nstream\n${cm}\nendstream`,
  `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${img.length + 1} >>\nstream\n${img}>\nendstream`,
];
let out = '%PDF-1.4\n';
const offs = [];
objs.forEach((o, i) => {
  offs.push(out.length);
  out += `${i + 1} 0 obj\n${o}\nendobj\n`;
});
const x = out.length;
out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
out += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
fs.writeFileSync(new URL('./chapter.pdf', import.meta.url), out, 'latin1');

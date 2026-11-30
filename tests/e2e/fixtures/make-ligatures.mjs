/** Regenerates ligatures.pdf (2.1.0.1, 2.1.0.2): fi, fl and ffi glyphs whose ToUnicode gives control and private-use codes, an unnamed ft glyph it gives as a space, as some ebook PDFs do, a compound hyphen at a line end, and a word re-placed mid-word before its ligature (2.1.1.1). Usage: node tests/e2e/fixtures/make-ligatures.mjs */
import fs from 'node:fs';
const lines = ['But his \\001nancial manager, a cruel and self-', 'serving man, \\002ed the o\\003ce.', 'He le\\004 a\\004er an hour, as he o\\004en did.'];
// 2.1.1.1: some ebooks start a new text object mid-word, at a ligature (an fl named /fl that
// ToUnicode gives as a space): "It re", then BT … Tm "\005ected the light." where "re" ends
// (5 glyphs: 2170/1000 em). pdf.js trims the space and the run starts a ligature's width later.
const content =
  'BT /F1 14 Tf 20 120 Td 17 TL ' +
  lines.map((l) => `(${l}) Tj T*`).join(' ') +
  ` (It re) Tj ET BT /F1 14 Tf 1 0 0 1 ${(20 + 2.17 * 14).toFixed(2)} 69 Tm (\\005ected the light.) Tj ET`;
const cm = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def 1 begincodespacerange <00> <FF> endcodespacerange 5 beginbfchar <01> <0002> <02> <0003> <03> <E001> <04> <0020> <05> <0020> endbfchar endcmap CMapName currentdict /CMap defineresource pop end end';
// plain widths (Times' own are close enough for a test); the ligatures a little wider than an f
const widths = Array.from({ length: 255 }, (_, i) => (i < 5 ? [556, 556, 833, 600, 556][i] : i + 1 === 32 ? 250 : i + 1 === 102 ? 333 : 480)).join(' ');
const objs = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 340 160] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  `<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /fi /fl /ffi /g4 /fl] >> /FirstChar 1 /LastChar 255 /Widths [${widths}] /ToUnicode 6 0 R >>`,
  `<< /Length ${cm.length} >>\nstream\n${cm}\nendstream`,
];
let out = '%PDF-1.4\n'; const offs = [];
objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const x = out.length;
out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
out += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
fs.writeFileSync(new URL('./ligatures.pdf', import.meta.url), out, 'latin1');

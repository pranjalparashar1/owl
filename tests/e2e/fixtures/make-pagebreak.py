"""Regenerates pagebreak.pdf (2.5.5.1): pictures that cross a page break, as books made from ebooks
draw them: the picture is drawn whole on both pages and the page's edge cuts it (pranjal's page 611,
"The Takeover"). Pages 1-2: text. Page 3: a chapter opener whose photo (A, ten colour bands) starts
low and runs off the bottom. Page 4: A again, shifted up so its rest shows, a second photo (B) and its
caption, then photo C, of which only a sliver shows before the page ends. Page 5: C again, its rest,
and its caption. 2.5.5.2, as pranjal's real pages do it: page 6 is photo D alone (no text), clipped
to the text area and running past the page's foot; page 7 draws D again, shifted up and clipped the
same way, so the two clips show it end to end, then its caption. Page 8: text.
Usage: python3 tests/e2e/fixtures/make-pagebreak.py  (needs reportlab and Pillow)"""
from pathlib import Path
from PIL import Image
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

W, H = 432, 648
OUT = Path(__file__).with_name('pagebreak.pdf')
PARA = ('They rode north through the market, where the stalls were only half assembled and the traders '
        'argued over the best positions in voices still rough with sleep. A boy ran beside them for a '
        'while, offering apples, then figs, then the extraordinary promise of a map. ')


def photo(w, h, hue):
    im = Image.new('RGB', (w, h))
    px = im.load()
    for y in range(h):
        band = y * 10 // h
        for x in range(w):
            v = (60 if band % 2 else 190) + x * 50 // w
            px[x, y] = ((v + hue) % 256, band * 22, (255 - v + hue) % 256)
    return ImageReader(im)


def text(c, y):
    c.setFont('Times-Roman', 11)
    words, line = PARA.split(), ''
    for _ in range(7):
        for w in words:
            t = f'{line} {w}'.strip()
            if c.stringWidth(t, 'Times-Roman', 11) > W - 108:
                c.drawString(54, y, line)
                y -= 15
                line = w
            else:
                line = t
    c.drawString(54, y, line)


c = canvas.Canvas(str(OUT), pagesize=(W, H))
for _ in range(2):
    text(c, H - 72)
    c.showPage()
A, B, C = photo(300, 400, 0), photo(300, 225, 40), photo(300, 350, 90)
aw = W - 108
ah, bh, ch = aw * 4 / 3, aw * 0.75, aw * 350 / 300
# page 3: the opener, A from 120 pt above the foot down past it
c.setFont('Times-Roman', 12)
c.drawCentredString(W / 2, H - 260, '82')
c.setFont('Times-Roman', 20)
c.drawCentredString(W / 2, H - 290, 'The Takeover')
c.setFont('Times-Italic', 11)
c.drawCentredString(W / 2, H - 315, 'Twitter, Thursday, October 27, 2022')
c.drawImage(A, 54, 120 - ah, aw, ah)
c.showPage()
# page 4: the rest of A (its top 120 pt above the page), B, B's caption, a sliver of C
c.drawImage(A, 54, H - (ah - 120), aw, ah)
by = H - (ah - 120) - 6 - bh
c.drawImage(B, 54, by, aw, bh)
c.setFont('Times-Roman', 7)
c.drawString(60, by - 14, 'Antonio Gracias, Kyle Corcoran, Kate Claassen, and Musk with Pappy Van Winkle bourbon')
shown = 40
c.drawImage(C, 54, shown - ch, aw, ch)
c.showPage()
# page 5: C, its sliver above the page, and its caption
c.drawImage(C, 54, H - (ch - shown), aw, ch)
c.setFont('Times-Roman', 7)
c.drawString(120, H - (ch - shown) - 14, 'David Sacks and Gracias standing in the war room')
c.showPage()
# pages 6-7: D clipped to the text area [T, H - T] on each page, its top at the clip's top on page 6
T = 54
D = photo(300, 700, 160)
dh = aw * 700 / 300
area = H - 2 * T
for k in range(2):
    c.saveState()
    p = c.beginPath()
    p.rect(54, T, aw, area)
    c.clipPath(p, stroke=0, fill=0)
    top = H - T + k * area  # D's top, in PDF space (above the page on page 7)
    c.drawImage(D, 54, top - dh, aw, dh)
    c.restoreState()
    if k:
        c.setFont('Times-Roman', 7)
        c.drawString(110, top - dh - 14, 'Musk in the war room, the night the deal closed')
    c.showPage()
text(c, H - 72)
c.showPage()
c.save()
print('wrote', OUT)

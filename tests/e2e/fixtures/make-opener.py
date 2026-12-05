"""Regenerates opener.pdf (2.5.5.21): display lines a book centres and breaks over two lines, as
pranjal's book does on page 608 ("82 / The Takeover / Twitter, / Thursday, October 27, 2022", the
subtitle broken after "Twitter,"). Page 1: text. Page 2: that opener, nothing else on the page.
Page 3: a chapter whose title wraps onto a second centred line, then text. Page 4: a picture and its
caption, centred under it over two lines at the text's size, then text. Page 5: an epigraph of three
short centred lines in roman (verse: each line stays its own), then text. Page 6 (page 617): a dark
photo over 40% of the page and its short caption, nothing else; not a scan. Page 7: text.
Usage: python3 tests/e2e/fixtures/make-opener.py  (needs reportlab)"""
from pathlib import Path
from PIL import Image
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

W, H = 612, 792
L, R = 72, W - 72
OUT = Path(__file__).with_name('opener.pdf')
PARA = ('The closing of the deal had been scheduled for Friday, and everyone in the building assumed it would '
        'happen in the usual orderly way, with lawyers trading signature pages long after the markets had shut. '
        'Instead the plan changed on Thursday afternoon, when a small group gathered in a glass room on the second '
        'floor and decided that waiting another night carried more risk than moving at once. ')


def text(c, y, paras=3):
    c.setFont('Times-Roman', 11)
    for _ in range(paras):
        words, line, first = PARA.split() * 2, '', True
        for w in words:
            t = f'{line} {w}'.strip()
            x = L + (18 if first else 0)
            if c.stringWidth(t, 'Times-Roman', 11) > R - x:
                c.drawString(x, y, line)
                y -= 15
                line, first = w, False
            else:
                line = t
        c.drawString(L, y, line)
        y -= 15
        if y < 100:
            break
    return y


def centre(c, y, s, font, size):
    c.setFont(font, size)
    c.drawCentredString(W / 2, y, s)


c = canvas.Canvas(str(OUT), pagesize=(W, H))
text(c, H - 72, 4)
c.showPage()
# page 2: the opener alone, its subtitle broken after "Twitter,"
centre(c, H - 200, '82', 'Times-Roman', 14)
centre(c, H - 240, 'The Takeover', 'Times-Bold', 24)
centre(c, H - 280, 'Twitter,', 'Times-Italic', 12)
centre(c, H - 296, 'Thursday, October 27, 2022', 'Times-Italic', 12)
c.showPage()
# page 3: a title over two centred lines, then text
centre(c, H - 150, '83', 'Times-Roman', 14)
centre(c, H - 190, 'The Long Night Before', 'Times-Bold', 24)
centre(c, H - 218, 'the Closing Bell', 'Times-Bold', 24)
text(c, H - 280, 3)
c.showPage()
# page 4: a picture and its caption over two centred lines at the text's size, then text
c.setFillColorRGB(0.25, 0.4, 0.6)
c.rect(L + 40, H - 400, R - L - 80, 300, stroke=0, fill=1)
c.setFillColorRGB(0, 0, 0)
centre(c, H - 420, 'Antonio Gracias, Kyle Corcoran, Kate Claassen,', 'Times-Roman', 11)
centre(c, H - 435, 'and Musk with Pappy Van Winkle bourbon', 'Times-Roman', 11)
text(c, H - 480, 2)
c.showPage()
# page 5: an epigraph, three centred lines of verse, then text
centre(c, H - 150, 'The woods are lovely, dark and deep,', 'Times-Roman', 11)
centre(c, H - 165, 'But I have promises to keep,', 'Times-Roman', 11)
centre(c, H - 180, 'And miles to go before I sleep.', 'Times-Roman', 11)
text(c, H - 240, 3)
c.showPage()
# page 6: a dark photo (dark from top to bottom in most columns, like a scan's spine shadow) and its caption
im = Image.new('L', (300, 430))
px = im.load()
for y in range(430):
    for x in range(300):
        px[x, y] = 30 if 40 < x < 260 else 200 - y // 4
c.drawImage(ImageReader(im.convert('RGB')), 112, H - 630, 388, 558)
centre(c, H - 650, 'James and Andrew Musk', 'Times-Roman', 9)
c.showPage()
text(c, H - 72, 4)
c.showPage()
c.save()
print('wrote', OUT)

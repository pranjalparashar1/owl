"""Regenerates captions.pdf (2.1.3.6, pranjal's Optimus page 77): twelve 6x9 in. pages of prose
(10.5 pt). Page 7 is a chapter opening with two pictures, each with a centred caption at 10 pt
(56% of the page's width, as in the book; only a little smaller than the text, so size alone can't tell it's a caption) and little else.
"OceanofPDF.com" (white, invisible) sits under the last line of pages 3, 7 and 11 only (2.1.3.7:
the real book stamps it at some section ends, too few pages for a running-head rule). Pages 3, 5, 8, 10 and 11 open sections with an italic subheading at text size.
A last page holds only a visible stamp (2.1.3.14), as the real book's section ends do.
Usage: python3 tests/e2e/fixtures/make-captions.py  (needs reportlab and Pillow)"""
from pathlib import Path
import random
from PIL import Image, ImageDraw
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

W, H = 432, 648
OUT = Path(__file__).with_name('captions.pdf')
L, R, TOP = 54, 378, 590
SIZE, LEAD = 10.5, 14
rnd = random.Random(3)
POOL = ('the team met early each morning to test the new hand against a drill a cup and a pencil '
        'while engineers argued over joints tendons and motors and the prototype slowly learned '
        'to grip without crushing what it held').split()


def para(n):
    return ' '.join(rnd.choice(POOL) for _ in range(n)).capitalize() + '.'


def lines_of(c, text, font, size, width):
    out, cur = [], ''
    for w in text.split():
        nxt = (cur + ' ' + w).strip()
        if c.stringWidth(nxt, font, size) > width:
            out.append(cur)
            cur = w
        else:
            cur = nxt
    return out + [cur]


def prose(c, y, paras, first_indent=False):
    for k, p in enumerate(paras):
        ls = lines_of(c, p, 'Times-Roman', SIZE, R - L)
        for i, ln in enumerate(ls):
            if y < 60:
                return y
            x = L + (14 if i == 0 and (k > 0 or first_indent) else 0)
            c.setFont('Times-Roman', SIZE)
            c.drawString(x, y, ln)
            y -= LEAD
    return y


def picture(w, h, seed):
    im = Image.new('L', (w, h), 235)
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    for _ in range(40):
        x, y = r.randrange(w), r.randrange(h)
        d.ellipse([x, y, x + r.randrange(20, 80), y + r.randrange(20, 80)], fill=r.randrange(60, 200))
    return ImageReader(im.convert('RGB'))


def stamp(c, y, size=SIZE):
    c.setFillColorRGB(1, 1, 1)
    c.setFont('Times-Italic', size)
    c.drawCentredString(W / 2, y, 'OceanofPDF.com')
    c.setFillColorRGB(0, 0, 0)


c = canvas.Canvas(str(OUT), pagesize=(W, H))
SUBS = {3: 'Human touch', 5: 'The first grip', 8: 'Fingers and tendons', 10: 'A cup of coffee', 11: 'Walking'}
for n in range(1, 13):
    if n == 7:
        c.setFont('Times-Roman', 14)
        c.drawCentredString(W / 2, 560, '77')
        c.line(W / 2 - 16, 552, W / 2 + 16, 552)
        c.setFont('Times-Roman', 24)
        c.drawCentredString(W / 2, 515, 'Optimus Prime')
        c.setFont('Times-Italic', 16)
        c.drawCentredString(W / 2, 490, 'Tesla, 2021–2022')
        c.drawImage(picture(242, 142, 1), 95, 315, 242, 142)
        c.setFont('Times-Roman', 10)
        c.drawCentredString(W / 2, 300, 'A slide showing components of Optimus’s hand')
        c.drawImage(picture(242, 141, 2), 95, 140, 242, 141)
        c.drawCentredString(W / 2, 125, 'The robot making a heart, the logo for AI Day 2')
        stamp(c, 111)
        stamp(c, 90, 30)  # 2.1.3.13: a large copy too, as in the real book
    else:
        y = TOP
        if n in SUBS:
            y -= LEAD * (8 if n in (5, 10) else 0)  # some mid-page
            if n in (5, 10):
                y = prose(c, TOP, [para(70)], True) - LEAD * 0.6
            c.setFont('Times-Italic', SIZE)
            c.drawString(L, y, SUBS[n])
            y -= LEAD * 1.3
        y = prose(c, y, [para(rnd.randrange(60, 110)) for _ in range(6)], n not in SUBS)
        c.setFont('Times-Roman', 9)
        c.drawCentredString(W / 2, 30, str(70 + n))
        if n in (3, 11):  # 2.1.3.7: like pranjal's book, only at some section ends
            stamp(c, max(y, 44))
            stamp(c, max(y, 44) - 40 if y > 90 else 560, 30)
    c.showPage()
# 2.1.3.14: a page that holds only the stamp (the real book ends sections with one); visible here
c.setFont('Times-Italic', SIZE)
c.drawCentredString(W / 2, 600, 'OceanofPDF.com')
c.showPage()
c.save()
print('wrote', OUT)

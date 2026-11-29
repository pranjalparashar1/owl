"""Regenerates figures.pdf, the dark-mode image fixture: page 1 has text, a colour photo (top
left: a sky-to-grass "landscape" with a red sun), a white-background bar chart (top right) and
a photo rotated 20° (bottom). Page 2 is a full-page scan (an image of black text on cream
paper). Page 3 is a black-and-white photo with a pale sky (about 58% near-white, like the
Starship photos that went negative in 2.0.0). Page 4 is a high-key black-and-white photo: a
grey rocket and tower against an overcast sky that is ~78% light grey with only ~13% mid-greys,
like the Starship photo (Elon Musk, p. 436) that 2.0.1 still showed as a negative. Dark/Black should keep the photos' colours and
invert the chart, the scan and the text.
Usage: python3 tests/e2e/fixtures/make-figures.py  (needs reportlab and Pillow)"""
from io import BytesIO
from pathlib import Path
import random
from PIL import Image, ImageDraw, ImageFilter
from reportlab.lib.pagesizes import A5
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

W, H = A5
OUT = Path(__file__).with_name('figures.pdf')


def photo(w=240, h=160):
    im = Image.new('RGB', (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / h
        if t < 0.6:  # sky: deep blue to light blue
            c = (int(30 + 90 * t), int(80 + 120 * t), int(170 + 70 * t))
        else:  # grass
            c = (40, int(150 - 80 * (t - 0.6)), 50)
        d.line([(0, y), (w, y)], fill=c)
    d.ellipse([w * 0.65, h * 0.12, w * 0.85, h * 0.42], fill=(220, 40, 30))
    return im


def chart(w=240, h=160):
    im = Image.new('RGB', (w, h), (255, 255, 255))
    d = ImageDraw.Draw(im)
    d.line([(20, h - 20), (w - 10, h - 20)], fill=(0, 0, 0), width=2)
    d.line([(20, 10), (20, h - 20)], fill=(0, 0, 0), width=2)
    for i, (v, c) in enumerate([(0.5, (37, 99, 235)), (0.8, (220, 38, 38)), (0.35, (22, 163, 74))]):
        x = 40 + i * 60
        d.rectangle([x, h - 20 - v * (h - 40), x + 36, h - 21], fill=c)
    return im


def scan(w=600, h=850):
    im = Image.new('RGB', (w, h), (246, 240, 222))
    d = ImageDraw.Draw(im)
    for row in range(30):
        y = 60 + row * 25
        for word in range(8):
            x = 50 + word * 64
            d.rectangle([x, y, x + 50, y + 10], fill=(30, 28, 25))
    return im


def bw_photo(w=300, h=400):
    # a high-key black-and-white "photo": pale overcast sky, a dark rocket, grey ground, grain
    rnd = random.Random(7)
    im = Image.new('L', (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=int(250 - 40 * t) if t < 0.82 else int(150 - 60 * (t - 0.82)))
    for k in range(6):  # soft clouds
        x, y = rnd.randint(0, w), rnd.randint(0, int(h * 0.5))
        d.ellipse([x - 50, y - 15, x + 50, y + 15], fill=rnd.randint(215, 235))
    d.polygon([(w * 0.55, h * 0.08), (w * 0.68, h * 0.2), (w * 0.68, h * 0.8), (w * 0.42, h * 0.8), (w * 0.42, h * 0.2)], fill=95)
    d.rectangle([w * 0.12, h * 0.6, w * 0.24, h * 0.85], fill=120)  # a grey tower
    d.ellipse([w * 0.7, h * 0.72, w * 0.95, h * 1.05], fill=150)  # a figure in the foreground
    im = im.filter(ImageFilter.GaussianBlur(1.5))
    px = im.load()
    for y in range(h):
        for x in range(w):
            px[x, y] = max(0, min(255, px[x, y] + rnd.randint(-12, 12)))
    return im.convert('RGB')


def overcast_photo(w=300, h=420):
    # pale overcast sky: a smooth gradient with brighter and darker cloud banks, then a narrow
    # stainless rocket and a lattice tower in mid-greys
    rnd = random.Random(11)
    im = Image.new('L', (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):
        d.line([(0, y), (w, y)], fill=int(238 - 50 * y / h))
    for k in range(14):
        x, y = rnd.randint(-40, w + 40), rnd.randint(0, h)
        rx, ry = rnd.randint(40, 110), rnd.randint(14, 40)
        d.ellipse([x - rx, y - ry, x + rx, y + ry], fill=rnd.randint(196, 246))
    im = im.filter(ImageFilter.GaussianBlur(9))
    d = ImageDraw.Draw(im)
    d.rectangle([w * 0.42, h * 0.05, w * 0.53, h], fill=130)  # rocket
    d.rectangle([w * 0.46, h * 0.05, w * 0.53, h], fill=60)  # its shadowed side
    d.rectangle([w * 0.66, 0, w * 0.7, h], fill=110)  # tower
    for y in range(10, h, 34):
        d.line([(w * 0.53, y), (w * 0.66, y + 20)], fill=95, width=2)  # tower arms
    im = im.filter(ImageFilter.GaussianBlur(0.8))
    px = im.load()
    for y in range(h):
        for x in range(w):
            px[x, y] = max(0, min(255, px[x, y] + rnd.randint(-5, 5)))
    return im.convert('RGB')


def reader(im):
    buf = BytesIO()
    im.save(buf, 'PNG')
    buf.seek(0)
    return ImageReader(buf)


c = canvas.Canvas(str(OUT), pagesize=A5)
c.setTitle('Figure Sampler')
c.setFont('Helvetica-Bold', 16)
c.drawString(40, H - 50, 'Figures')
c.setFont('Helvetica', 11)
c.drawString(40, H - 70, 'A photo, a chart and a rotated photo on one page.')
c.drawImage(reader(photo()), 30, H - 230, 180, 120)
c.drawImage(reader(chart()), 230, H - 230, 180, 120)
c.saveState()
c.translate(150, 120)
c.rotate(20)
c.drawImage(reader(photo()), 0, 0, 150, 100)
c.restoreState()
c.showPage()
c.drawImage(reader(scan()), 0, 0, W, H)
c.showPage()
c.drawImage(reader(bw_photo()), 60, H - 460, 300, 400)
c.showPage()
c.drawImage(reader(overcast_photo()), 60, H - 480, 300, 420)
c.showPage()
c.save()
print(OUT)

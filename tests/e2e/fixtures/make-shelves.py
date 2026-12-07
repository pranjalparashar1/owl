"""Regenerates shelves.pdf, the 2.7.6.1 gallery fixture: 10 A5 pages whose outline has three
one-page entries up front (Cover, Title, Contents), a six-page chapter and a one-page Notes, so
the short rooms share a row of the gallery wall and the chapter has its own.
Usage: python3 tests/e2e/fixtures/make-shelves.py  (needs reportlab)"""
from pathlib import Path
from reportlab.lib.pagesizes import A5
from reportlab.pdfgen import canvas

W, H = A5
OUT = Path(__file__).with_name('shelves.pdf')
ROOMS = {1: 'Cover', 2: 'Title Page', 3: 'Contents', 4: 'Chapter One: The Wall', 10: 'Notes'}
TEXT = ('The gallery hangs every page of the book on one wall, a chapter under its title, '
        'and the short rooms at the front share a row. ') * 3

c = canvas.Canvas(str(OUT), pagesize=A5)
for p in range(1, 11):
    key = f'p{p}'
    c.bookmarkPage(key)
    if p in ROOMS:
        c.addOutlineEntry(ROOMS[p], key, 0)
    y = H - 90
    if p in ROOMS:
        c.setFont('Times-Bold', 16)
        c.drawString(48, y, ROOMS[p])
        y -= 36
    c.setFont('Times-Roman', 11)
    words = TEXT.split()
    line = []
    for w in words:
        line.append(w)
        if len(line) == 11:
            c.drawString(48, y, ' '.join(line))
            line = []
            y -= 16
    c.drawCentredString(W / 2, 40, str(p))
    c.showPage()
c.save()

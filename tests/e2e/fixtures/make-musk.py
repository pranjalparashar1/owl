"""Regenerates musk.pdf, the Perch 2.6.1 fixture: a short biography titled "Elon Musk" (author
"Walter Isaacson") in three chapters, where later chapters say only "Musk" (Perch must read it as
Elon Musk from the title), with places, organisations and events.
Usage: python3 tests/e2e/fixtures/make-musk.py  (needs reportlab)"""
from pathlib import Path
from reportlab.lib.pagesizes import A5
from reportlab.pdfgen import canvas

W, H = A5
LEFT, TOP, LINE = 44, H - 78, 17

PAGES = {
    1: [('h', 'Adventurer'),
        ('p', 'Elon Musk was born in Pretoria in 1971. His father Errol Musk was an engineer who designed shopping malls.')],
    2: [('p', 'As a boy he read the whole Encyclopaedia Britannica. Elon Musk later said that books raised him.'),
        ('p', 'At seventeen Musk left for Canada and stayed with a cousin in Saskatchewan.')],
    3: [('p', 'At Queen\'s University in Kingston he met Justine Wilson, and Elon Musk began to talk about electric cars.')],
    4: [('h', 'Zip2'),
        ('p', 'Musk founded Zip2 with his brother Kimbal in Palo Alto. Musk slept in the office and showered at the YMCA.')],
    5: [('p', 'Their grandfather had flown across Africa after World War II, and Kimbal liked to tell the story.'),
        ('p', 'After the Netscape IPO investors wanted anything on the web, and Compaq bought Zip2 for over three hundred million dollars.')],
    6: [('p', 'With the money Musk started X.com in Palo Alto, which later merged with PayPal.')],
    7: [('h', 'Rockets'),
        ('p', 'SpaceX was founded in El Segundo to make rockets cheaper.')],
    8: [('p', 'Tesla shipped its first Roadster, and Musk drove one through Los Angeles.')],
}


def wrap(c, text, font, size, width):
    words, line, out = text.split(' '), '', []
    for w in words:
        trial = f'{line} {w}'.strip()
        if c.stringWidth(trial, font, size) > width and line:
            out.append(line)
            line = w
        else:
            line = trial
    if line:
        out.append(line)
    return out


out = Path(__file__).with_name('musk.pdf')
c = canvas.Canvas(str(out), pagesize=A5)
c.setTitle('Elon Musk')
c.setAuthor('Walter Isaacson')
width = W - LEFT * 2
for n in range(1, 9):
    c.setFont('Helvetica', 8)
    c.drawCentredString(W / 2, 34, str(n))
    y = TOP
    for kind, body in PAGES[n]:
        if kind == 'h':
            key = f'ch{n}'
            c.bookmarkPage(key)
            c.addOutlineEntry(body, key, level=0)
            c.setFont('Times-Bold', 16)
            c.drawString(LEFT, y, body)
            y -= LINE * 1.6
            continue
        c.setFont('Times-Roman', 12)
        for i, ln in enumerate(wrap(c, body, 'Times-Roman', 12, width)):
            c.drawString(LEFT + (14 if i == 0 else 0), y, ln)
            y -= LINE
        y -= LINE * 0.5
    c.showPage()
c.save()

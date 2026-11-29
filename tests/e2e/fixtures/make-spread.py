"""Regenerates the Spread mode (2.1) reflow fixtures.

novel.pdf: a 5.5 x 8.5 in novel. Justified Times 11 pt with first-line indents, italics, bold,
dialogue, hyphenated line ends, running headers (book title on even pages, chapter on odd),
page numbers at the foot, chapters that open lower on a new page, a scene break (* * *), and
paragraphs that run across pages.
paper.pdf: an A4 two-column paper. Title and abstract span both columns, numbered section
headings, a vector diagram with labels, a raster photo, a table, a display equation, a
footnote, running header and page numbers.
scan.pdf: three of novel.pdf's pages as images only (no text layer), like a scanned book.
Usage: python3 tests/e2e/fixtures/make-spread.py  (needs reportlab, Pillow and pdftoppm)"""
from io import BytesIO
from pathlib import Path
import random
import re
import subprocess
import tempfile
from PIL import Image, ImageDraw, ImageFilter
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_JUSTIFY, TA_CENTER, TA_LEFT
from reportlab.lib.units import inch
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
from reportlab.platypus import (BaseDocTemplate, Frame, PageTemplate, Paragraph, Spacer, PageBreak,
                                NextPageTemplate, Table, TableStyle, Flowable, FrameBreak, Image as RLImage)

DIR = Path(__file__).parent
random.seed(7)
SHY = '­'

WORDS = ('the river ran under a grey morning and the town woke slowly while carts rattled over stones '
         'she remembered her mother standing at the window with a letter that nobody had opened '
         'there were rumours of soldiers in the hills and of a merchant who paid in foreign silver '
         'every evening the bells rang across the valley and the old men argued about the harvest').split()
LONG = ['ex' + SHY + 'tra' + SHY + 'or' + SHY + 'di' + SHY + 'nary', 'un' + SHY + 'der' + SHY + 'stand' + SHY + 'ing',
        'con' + SHY + 'ver' + SHY + 'sa' + SHY + 'tion', 'im' + SHY + 'pa' + SHY + 'tient' + SHY + 'ly',
        'ac' + SHY + 'com' + SHY + 'mo' + SHY + 'da' + SHY + 'tion', 'cir' + SHY + 'cum' + SHY + 'stances',
        'ap' + SHY + 'pre' + SHY + 'hen' + SHY + 'sion', 'mer' + SHY + 'chan' + SHY + 'dise']

PROSE = [
    'The ferry left before the light was properly up, and Mara stood at the rail with her collar turned against the wind. Below her the river moved like something that had somewhere better to be. On the far bank the town was still a grey suggestion of roofs and chimneys, and only the bakery showed a window lit.',
    'She had not slept. The letter was still in her coat, folded twice and sealed with wax the colour of old blood, and she had carried it for three days without once deciding to open it. Her mother had always said that a letter you are afraid of has already been read by your heart.',
    '“You’ll want to sit down when we cross the bar,” said the boatman, not unkindly. “The current takes the stern and people go over the side who think they know better.”',
    'She thanked him and did not sit down. There was a particular kind of <i>stubbornness</i> that ran in her family, and she had never been sure whether it was a virtue or simply a habit that nobody had bothered to break.',
    'Tobias was waiting on the landing with two horses and an expression that suggested he had been waiting for some time. He was taller than she remembered, and thinner, and there was a new scar along his jaw that he did not explain and she did not ask about. Some conversations are better left for the road.',
    'They rode north through the market, where the stalls were only half assembled and the traders argued over the best positions in voices still rough with sleep. A boy ran beside them for a while, offering apples, then figs, then the extraordinary promise of a map that showed every inn between here and the coast.',
    'By noon the road had climbed into the hills. The fields gave way to stone walls and the stone walls to open heath, purple and brown and silver where the wind combed the grass flat. Old Wren, who had driven cattle along this road for forty years, used to say that the hills were the only honest country left, because they never pretended to be anything but hard.',
    'They stopped at a well beside a ruined chapel. Tobias drew the water and offered her the first cup, and for a moment, with the sun on her face and the horses cropping the turf, she let herself forget why they had come.',
    '“You haven’t opened it,” he said. It was not a question.',
    '“No.”',
    '“Will you?”',
    'She looked at the chapel, at the empty window where glass had once told a story in red and blue, and she thought about the long accommodation that every family makes with its secrets. <i>Not yet,</i> she wanted to say. Instead she said nothing at all, and after a while he nodded as if she had answered.',
    'That evening they reached the village of Harrow Cross, which was smaller than its name and older than anyone could prove. The inn had one room to spare and a landlord who looked at the two of them with frank curiosity before deciding, visibly, that it was none of his business.',
    'Over supper the talk in the common room turned to soldiers. A company had been seen on the ridge road, some said, though others insisted it was only surveyors, and one man swore he had heard that a merchant from across the water was paying for the work in foreign silver. Nobody could agree on what the work was.',
]
_pi = 0

NAMES = ['Mara', 'Tobias', 'Elena', 'the captain', 'old Wren']


def sentence():
    n = random.randint(9, 22)
    w = [random.choice(WORDS) for _ in range(n)]
    for _ in range(random.randint(0, 2)):
        w.insert(random.randint(1, n - 1), random.choice(LONG))
    if random.random() < 0.25:
        i = random.randint(1, n - 2)
        w[i] = f'<i>{w[i]}</i>'
    w[0] = random.choice(NAMES) if random.random() < 0.3 else w[0]
    s = ' '.join(w)
    return s[0].upper() + s[1:] + random.choice(['.', '.', '.', '?', '!'])


def paragraph():
    global _pi
    _pi += 1
    return hyph(PROSE[_pi % len(PROSE)])


def hyph(t):
    # soft hyphens in long words, so justified lines break them (reportlab embeddedHyphenation)
    def cut(m):
        w = m.group(0)
        return w[:len(w) // 2] + SHY + w[len(w) // 2:] if len(w) >= 9 else w
    return re.sub(r'(?<![<&/])\b[a-z]{9,}\b', cut, t)


def _unused():
    if random.random() < 0.18:
        return f'“{sentence()[:-1]},” said {random.choice(NAMES)}. “<i>{sentence()}</i>”'
    return ' '.join(sentence() for _ in range(random.randint(2, 6)))


class Book(BaseDocTemplate):
    def __init__(self, path, **kw):
        super().__init__(str(path), **kw)
        self.chapter = ''

    def afterFlowable(self, f):
        if isinstance(f, Paragraph) and f.style.name == 'chap':
            self.chapter = f.getPlainText()


def make_novel():
    W, H = 5.5 * inch, 8.5 * inch
    doc = Book(DIR / 'novel.pdf', pagesize=(W, H), title='The Salt Road', author='Owl Tests')
    frame = Frame(0.7 * inch, 0.75 * inch, W - 1.4 * inch, H - 1.55 * inch, id='f', leftPadding=0, rightPadding=0,
                  topPadding=0, bottomPadding=0)

    def deco(c, d):
        n = c.getPageNumber()
        c.setFont('Times-Roman', 9)
        c.drawCentredString(W / 2, 0.45 * inch, str(n))
        c.setFont('Times-Italic', 9)
        c.drawCentredString(W / 2, H - 0.5 * inch, 'The Salt Road' if n % 2 == 0 else (d.chapter or 'The Salt Road'))

    doc.addPageTemplates([PageTemplate(id='p', frames=[frame], onPage=deco)])
    body = ParagraphStyle('body', fontName='Times-Roman', fontSize=11, leading=14.2, alignment=TA_JUSTIFY,
                          firstLineIndent=16, embeddedHyphenation=1, uriWasteReduce=0.3)
    first = ParagraphStyle('first', parent=body, firstLineIndent=0)
    chap = ParagraphStyle('chap', fontName='Times-Bold', fontSize=20, leading=24, alignment=TA_CENTER, spaceBefore=60,
                          spaceAfter=30)
    brk = ParagraphStyle('brk', parent=body, alignment=TA_CENTER, firstLineIndent=0, spaceBefore=8, spaceAfter=8)
    story = []
    titles = ['The Ferry at Dawn', 'A Letter Unopened', 'Silver in the Hills', 'The Long Harvest']
    for ci, t in enumerate(titles):
        if ci:
            story.append(PageBreak())
        story.append(Paragraph(f'Chapter {ci + 1}: {t}', chap))
        story.append(Paragraph(paragraph(), first))
        for k in range(26):
            if k == 13:
                story.append(Paragraph('*&nbsp;&nbsp;*&nbsp;&nbsp;*', brk))
                story.append(Paragraph(paragraph(), first))
                continue
            story.append(Paragraph(paragraph(), body))
    doc.build(story)


class Diagram(Flowable):
    """Three labelled boxes joined by arrows: vector art with text labels inside."""

    def __init__(self, w, h):
        super().__init__()
        self.width, self.height = w, h

    def draw(self):
        c = self.canv
        bw, bh = self.width / 4, 34
        for i, label in enumerate(['Encoder', 'Attention', 'Decoder']):
            x = i * (bw + self.width / 8)
            c.setStrokeColorRGB(0.1, 0.2, 0.5)
            c.setFillColorRGB(0.85, 0.9, 1)
            c.roundRect(x, self.height / 2 - bh / 2, bw, bh, 6, stroke=1, fill=1)
            c.setFillColorRGB(0, 0, 0)
            c.setFont('Helvetica', 7)
            c.drawCentredString(x + bw / 2, self.height / 2 - 3, label)
            if i < 2:
                ax = x + bw
                c.line(ax + 2, self.height / 2, ax + self.width / 8 - 2, self.height / 2)
                c.line(ax + self.width / 8 - 6, self.height / 2 + 3, ax + self.width / 8 - 2, self.height / 2)
        c.setFont('Helvetica', 6)
        c.drawCentredString(self.width / 2, 2, 'inputs flow left to right')


def photo(w=320, h=200):
    im = Image.new('RGB', (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=(int(40 + 90 * t), int(90 + 100 * t), int(180 - 60 * t)))
    d.ellipse([w * 0.6, h * 0.15, w * 0.8, h * 0.45], fill=(230, 180, 40))
    b = BytesIO()
    im.save(b, 'JPEG', quality=80)
    b.seek(0)
    return b


def make_paper():
    W, H = A4
    m = 54
    gut = 18
    cw = (W - 2 * m - gut) / 2
    doc = BaseDocTemplate(str(DIR / 'paper.pdf'), pagesize=A4, title='Sparse Attention at Scale', author='Owl Tests')
    top = Frame(m, H - m - 190, W - 2 * m, 190, id='top', leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    c1 = Frame(m, m, cw, H - 2 * m - 190, id='c1', leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    c2 = Frame(m + cw + gut, m, cw, H - 2 * m - 190, id='c2', leftPadding=0, rightPadding=0, topPadding=0,
               bottomPadding=0)
    l1 = Frame(m, m, cw, H - 2 * m, id='l1', leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    l2 = Frame(m + cw + gut, m, cw, H - 2 * m, id='l2', leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)

    def deco(c, d):
        c.setFont('Helvetica', 8)
        c.drawCentredString(W / 2, 30, str(c.getPageNumber()))
        if c.getPageNumber() > 1:
            c.drawString(m, H - 36, 'Sparse Attention at Scale')

    doc.addPageTemplates([PageTemplate(id='first', frames=[top, c1, c2], onPage=deco),
                          PageTemplate(id='rest', frames=[l1, l2], onPage=deco)])
    body = ParagraphStyle('pb', fontName='Times-Roman', fontSize=10, leading=12, alignment=TA_JUSTIFY,
                          firstLineIndent=10, embeddedHyphenation=1)
    noind = ParagraphStyle('pn', parent=body, firstLineIndent=0)
    h1 = ParagraphStyle('h1', fontName='Times-Bold', fontSize=11.5, leading=14, spaceBefore=10, spaceAfter=4)
    title = ParagraphStyle('t', fontName='Times-Bold', fontSize=20, leading=24, alignment=TA_CENTER, spaceAfter=8)
    auth = ParagraphStyle('a', fontName='Times-Roman', fontSize=11, leading=14, alignment=TA_CENTER, spaceAfter=10)
    absS = ParagraphStyle('ab', fontName='Times-Roman', fontSize=9.5, leading=11.5, alignment=TA_JUSTIFY,
                          leftIndent=50, rightIndent=50)
    cap = ParagraphStyle('cap', fontName='Times-Roman', fontSize=8.5, leading=10, alignment=TA_LEFT, spaceAfter=6)
    eq = ParagraphStyle('eq', fontName='Times-Italic', fontSize=10, leading=14, alignment=TA_CENTER, spaceBefore=4,
                        spaceAfter=4)
    note = ParagraphStyle('note', fontName='Times-Roman', fontSize=7.5, leading=9)
    s = [Paragraph('Sparse Attention at Scale', title), Paragraph('A. Writer and B. Reader', auth),
         Paragraph('<b>Abstract.</b> ' + ' '.join(sentence() for _ in range(5)), absS),
         NextPageTemplate('rest'), FrameBreak()]
    for si, name in enumerate(['Introduction', 'Related Work', 'Method', 'Experiments', 'Conclusion']):
        s.append(Paragraph(f'{si + 1} {name}', h1))
        s.append(Paragraph(paragraph(), noind))
        for k in range(5):
            s.append(Paragraph(paragraph(), body))
            if si == 1 and k == 1:
                s.append(Diagram(cw, 70))
                s.append(Paragraph('<b>Figure 1:</b> The model in three stages.', cap))
            if si == 2 and k == 0:
                s.append(Paragraph('<font name="Symbol">a</font> = softmax(<i>QK</i><super>T</super> / '
                                   '<font name="Symbol">Ö</font><i>d</i>) <i>V</i>', eq))
            if si == 2 and k == 2:
                s.append(RLImage(photo(), width=cw, height=cw * 200 / 320))
                s.append(Paragraph('<b>Figure 2:</b> A photograph of the evaluation site.', cap))
            if si == 3 and k == 1:
                t = Table([['Model', 'Params', 'Score'], ['Dense', '110M', '71.2'], ['Sparse', '110M', '73.9'],
                           ['Sparse-L', '340M', '78.4']], colWidths=[cw * 0.4, cw * 0.3, cw * 0.3])
                t.setStyle(TableStyle([('FONT', (0, 0), (-1, -1), 'Times-Roman', 9),
                                       ('LINEABOVE', (0, 0), (-1, 0), 0.8, (0, 0, 0)),
                                       ('LINEBELOW', (0, 0), (-1, 0), 0.5, (0, 0, 0)),
                                       ('LINEBELOW', (0, -1), (-1, -1), 0.8, (0, 0, 0))]))
                s.append(t)
                s.append(Paragraph('<b>Table 1:</b> Results on the benchmark.', cap))
            if si == 0 and k == 2:
                s.append(Paragraph('<super>1</super> Code is available from the authors on request.', note))
    doc.build(s)


def make_scan():
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(['pdftoppm', '-r', '110', '-gray', '-f', '2', '-l', '4', str(DIR / 'novel.pdf'),
                        f'{tmp}/p'], check=True)
        pages = sorted(Path(tmp).glob('p-*.pgm'))
        W, H = 5.5 * inch, 8.5 * inch
        c = canvas.Canvas(str(DIR / 'scan.pdf'), pagesize=(W, H))
        for i, pg in enumerate(pages):
            im = Image.open(pg).convert('L')
            # scanner look: cream paper, slight tilt, a shadow at the spine
            im = im.rotate(0.6 if i % 2 else -0.5, fillcolor=255, resample=Image.BICUBIC)
            rgb = Image.merge('RGB', [im.point(lambda v: int(v * 0.96 + 4)), im.point(lambda v: int(v * 0.93 + 6)),
                                      im.point(lambda v: int(v * 0.85 + 10))])
            d = ImageDraw.Draw(rgb)
            for x in range(18):
                d.line([(x, 0), (x, rgb.height)], fill=(150 + x * 5, 145 + x * 5, 130 + x * 5))
            b = BytesIO()
            rgb.save(b, 'JPEG', quality=70)
            b.seek(0)
            c.drawImage(ImageReader(b), 0, 0, W, H)
            c.showPage()
        c.save()


make_novel()
make_paper()
make_scan()

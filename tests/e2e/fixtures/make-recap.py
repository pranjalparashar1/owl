"""Regenerates recap.pdf, the Perch 2.7.6.3 "So far" fixture: "The Callow Canal" (author "Iris
Hale"), a dense, invented history in two chapters. Chapter one runs pages 1-6, so a reader on page
6 gets the moments of pages 1-5 and nothing from page 6 on. Page 6 holds the line "Nobody expected
the flood", which must never show up in a recap read from page 6.
Usage: python3 tests/e2e/fixtures/make-recap.py  (needs reportlab)"""
from pathlib import Path
from reportlab.lib.pagesizes import A5
from reportlab.pdfgen import canvas

W, H = A5
LEFT, TOP, LINE = 44, H - 70, 15

PAGES = {
    1: [('h', 'The Canal'),
        ('p', 'In the spring of 1841 the Callow Harbour Board met to decide whether the town should dig a canal to the river Senn. Ada Merrow, who chaired the board, argued that the harbour would silt up within a generation unless ships could reach the deeper water inland. Most of the members were merchants who feared the cost, and the first vote went against her by a single voice.'),
        ('p', 'Merrow did not accept the result. She spent the summer collecting the soundings that pilots had taken at the harbour mouth over thirty years.')],
    2: [('p', 'The soundings showed that the channel had lost almost a fathom of depth in a decade. Merrow printed the figures as a pamphlet and paid boys to leave a copy on every counter in Callow. The merchants who had voted against the canal began to ask their captains whether the harbour was really getting shallower, and the captains, who had been scraping their keels for years, said that it was.'),
        ('p', 'By the autumn the mood in the town had turned, and the board agreed to hire an engineer to survey a route.')],
    3: [('p', 'The engineer was Tomas Reyne, a young surveyor from the north who had worked on the Pellam locks. Reyne walked the ground between Callow and the Senn for six weeks with two chainmen and a borrowed theodolite. His report proposed a cut of eleven miles with four locks, following the old drovers road along the valley floor.'),
        ('p', 'The cost he gave was forty thousand pounds, nearly twice what Merrow had promised the board.')],
    4: [('p', 'The figure caused uproar at the next meeting of the Harbour Board. Several members accused Merrow of hiding the true cost, and one of them, the timber merchant Silas Crane, resigned in protest and began to write letters against the canal in the county newspaper. Crane argued that the money would ruin the town and that the harbour could be dredged for a tenth of the price.'),
        ('p', 'Merrow answered that dredging would have to be repeated every few years for ever, while a canal would be paid for once.')],
    5: [('p', 'The quarrel was settled by the bank. The Senn Valley Bank agreed to lend thirty thousand pounds on the security of the harbour dues, provided that Reyne could cut the cost of the locks. Reyne redrew the plans with three locks instead of four, using a deeper cutting near Hollin Ford, and the board approved the canal in March 1842 by nine votes to three.'),
        ('p', 'Digging began at Callow quay in May, with two hundred labourers housed in huts along the line.')],
    6: [('p', 'Nobody expected the flood. In the second winter the Senn rose higher than anyone in Callow could remember and broke into the unfinished cutting at Hollin Ford, washing away a season of work and drowning four of the labourers in their huts.'),
        ('p', 'Crane wrote that the river itself had given its verdict on the canal.')],
    7: [('h', 'The Strike'),
        ('p', 'The labourers struck in the spring of 1844, demanding that the huts be moved to higher ground.')],
    8: [('p', 'Reyne sided with the men, and the board gave way within a fortnight.')],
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


out = Path(__file__).with_name('recap.pdf')
c = canvas.Canvas(str(out), pagesize=A5)
c.setTitle('The Callow Canal')
c.setAuthor('Iris Hale')
width = W - LEFT * 2
for n in range(1, 9):
    c.setFont('Helvetica', 8)
    c.drawCentredString(W / 2, 30, str(n))
    y = TOP
    for kind, body in PAGES[n]:
        if kind == 'h':
            key = f'ch{n}'
            c.bookmarkPage(key)
            c.addOutlineEntry(body, key, level=0)
            c.setFont('Times-Bold', 16)
            c.drawString(LEFT, y, body)
            y -= LINE * 1.8
            continue
        c.setFont('Times-Roman', 11)
        for i, ln in enumerate(wrap(c, body, 'Times-Roman', 11, width)):
            c.drawString(LEFT + (14 if i == 0 else 0), y, ln)
            y -= LINE
        y -= LINE * 0.5
    c.showPage()
c.save()

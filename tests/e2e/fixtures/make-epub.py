"""Regenerates lantern.epub, the 2.5 EPUB fixture: an EPUB 3 with a cover picture, a nav contents
(three chapters, one with a section), CSS classes for a centred scene break and an italic epigraph,
a figure with a caption, verse lines split by <br/>, a footnote mark, a bulleted list and enough
prose (about 20 of Owl's EPUB pages) to turn through. Standard library only.
Usage: python3 tests/e2e/fixtures/make-epub.py"""
import struct, zipfile, zlib
from pathlib import Path

OUT = Path(__file__).with_name('lantern.epub')


def png(w, h, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')


NAMES = ['Ada Lovelace', 'Charles Babbage', 'London', 'the Thames', 'Mary Somerville', 'Cambridge']
def prose(n, seed):
    out = []
    for i in range(n):
        a, b = NAMES[(i + seed) % len(NAMES)], NAMES[(i + seed + 2) % len(NAMES)]
        out.append(f'<p>In the evening {a} walked along the river towards {b}, thinking about engines that could weave '
                   f'algebraic patterns the way a loom weaves flowers and leaves. The lamps were lit one by one, and the '
                   f'fog that rose from the water made each of them a small <i>lantern</i> of its own, hung in the dark '
                   f'for nobody in particular. Paragraph {seed}.{i + 1} ends here.</p>')
    return '\n'.join(out)


def doc(title, body):
    return f'''<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>{title}</title><link rel="stylesheet" type="text/css" href="../css/book.css"/></head>
<body>
{body}
</body></html>'''


CH1 = doc('One', f'''<section epub:type="chapter">
<h1 id="c1">Chapter One: The River</h1>
<p class="epigraph">The engine weaves algebraic patterns.</p>
{prose(14, 1)}
<p class="break">* * *</p>
<p>After the break the story went on, with a note.<a epub:type="noteref" href="#n1">1</a></p>
<aside epub:type="footnote" id="n1"><p>1. A note about the engine.</p></aside>
{prose(6, 2)}
</section>''')
CH2 = doc('Two', f'''<section epub:type="chapter">
<h1 id="c2">Chapter Two: The Engine</h1>
{prose(8, 3)}
<figure><img src="../images/plate.png" alt="Plate"/><figcaption>Plate 1. The engine at rest.</figcaption></figure>
<h2 id="s21">The Loom</h2>
<p class="verse">The lamps are lit along the shore,<br/>the river keeps its counsel,<br/>and nothing hurries home.</p>
<ul><li>Cards for the pattern.</li><li>Cards for the numbers.</li></ul>
{prose(10, 4)}
</section>''')
CH3 = doc('Three', f'''<section epub:type="chapter">
<h1 id="c3">Chapter Three: Morning</h1>
{prose(12, 5)}
<p>The end.</p>
</section>''')
COVER = doc('Cover', '<div class="cover"><img src="../images/cover.png" alt="Cover"/></div>')
NAV = '''<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head>
<body><nav epub:type="toc"><ol>
<li><a href="text/ch1.xhtml">Chapter One: The River</a></li>
<li><a href="text/ch2.xhtml#c2">Chapter Two: The Engine</a><ol><li><a href="text/ch2.xhtml#s21">The Loom</a></li></ol></li>
<li><a href="text/ch3.xhtml">Chapter Three: Morning</a></li>
</ol></nav></body></html>'''
CSS = '.break { text-align: center; }\n.epigraph { font-style: italic; text-align: center; }\n.cover { text-align: center; }\n'
OPF = '''<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">owl-lantern</dc:identifier><dc:title>The Lantern Engine</dc:title>
<dc:creator>Owl Fixtures</dc:creator><dc:language>en</dc:language>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="css" href="css/book.css" media-type="text/css"/>
<item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
<item id="plate" href="images/plate.png" media-type="image/png"/>
<item id="cover" href="text/cover.xhtml" media-type="application/xhtml+xml"/>
<item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
<item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
<item id="ch3" href="text/ch3.xhtml" media-type="application/xhtml+xml"/>
</manifest>
<spine><itemref idref="cover"/><itemref idref="ch1"/><itemref idref="ch2"/><itemref idref="ch3"/></spine>
</package>'''

with zipfile.ZipFile(OUT, 'w') as z:
    z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip')  # stored, first
    d = zipfile.ZIP_DEFLATED
    z.writestr('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>', d)
    z.writestr('OEBPS/content.opf', OPF, d)
    z.writestr('OEBPS/nav.xhtml', NAV, d)
    z.writestr('OEBPS/css/book.css', CSS, d)
    z.writestr('OEBPS/images/cover.png', png(300, 450, (40, 70, 110)), d)
    z.writestr('OEBPS/images/plate.png', png(480, 300, (176, 120, 40)), d)
    for n, t in [('cover', COVER), ('ch1', CH1), ('ch2', CH2), ('ch3', CH3)]:
        z.writestr(f'OEBPS/text/{n}.xhtml', t, d)
print('wrote', OUT)

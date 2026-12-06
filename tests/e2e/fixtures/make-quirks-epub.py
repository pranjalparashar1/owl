"""Regenerates quirks.epub and rtl.epub, the 2.7.5.2 EPUB compatibility fixtures. Standard library only.

quirks.epub is an EPUB 2 (NCX contents, no nav) with the habits of older and converted books:
- a chapter in Windows-1252 (declared in its XML prolog), with curly quotes and accents;
- a chapter whose file name is stored percent-encoded in the ZIP ("Chapter%202.xhtml");
- a contents page as an <ol> whose marks the CSS turns off (ol { list-style-type: none }), its
  items <li><p>…</p></li>, plus a list numbered from start="3" and one in lower-alpha;
- a chapter title set by a class's size in px (p.ct { font-size: 28px });
- a <canvas> with fallback text, an epub:switch, and SVG text set as tspans.
rtl.epub is a short Arabic EPUB 3 (dir="rtl", page-progression-direction="rtl").
zip64.epub is quirks.epub written as ZIP64 (every size and offset in the 64-bit fields, as Java and
.NET zippers do), and Quirks.epub.zip is it as a folder ("Quirks.epub/…") zipped on the way.
Usage: python3 tests/e2e/fixtures/make-quirks-epub.py"""
import zipfile
from pathlib import Path

HERE = Path(__file__).parent

PROSE = ('<p>The “old” café by the station kept its lamps lit long after the last train, and the '
         'naïve clerk who swept it every night believed the trains would come back. Paragraph {n}.</p>')


def head(title, enc='utf-8'):
    return f'''<?xml version="1.0" encoding="{enc}"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:svg="http://www.w3.org/2000/svg">
<head><title>{title}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
'''


CSS = '''ol { list-style-type: none; }
ol.steps { list-style-type: decimal; }
.ct { font-size: 28px; text-align: center; }
'''

TOC = head('Contents') + '''<p class="ct">Contents</p>
<ol>
<li><p><a href="ch1.xhtml">The Station</a></p></li>
<li><p><a href="Chapter%202.xhtml">The Lamps</a></p></li>
</ol>
</body></html>'''

CH1 = head('One', 'windows-1252') + '<p class="ct" id="c1">The Station</p>\n' + '\n'.join(PROSE.format(n=i) for i in range(1, 5)) + '''
<ol class="steps" start="3"><li>Sweep the floor.</li><li><p>Light the lamps.</p></li></ol>
<ol class="steps" type="a" style="list-style-type: lower-alpha"><li>First thing.</li><li>Second thing.</li></ol>
<canvas width="100" height="50">Your reading system does not support canvas.</canvas>
<epub:switch id="s1"><epub:case required-namespace="http://www.w3.org/1998/Math/MathML">Math markup</epub:case><epub:default><p>The formula, in words.</p></epub:default></epub:switch>
<svg:svg width="300" height="60"><svg:text><svg:tspan x="0" y="20">Last train</svg:tspan><svg:tspan x="0" y="40">at midnight</svg:tspan></svg:text></svg:svg>
</body></html>'''

CH2 = head('Two') + '<p class="ct" id="c2">The Lamps</p>\n' + '\n'.join(PROSE.format(n=i) for i in range(5, 9)) + '\n</body></html>'

OPF = '''<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Quirks</dc:title><dc:creator>Owl Tests</dc:creator>
<dc:language>en</dc:language><dc:identifier id="id">owl-quirks</dc:identifier></metadata>
<manifest>
<item id="toc" href="toc.xhtml" media-type="application/xhtml+xml"/>
<item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
<item id="ch2" href="Chapter%202.xhtml" media-type="application/xhtml+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
</manifest>
<spine toc="ncx"><itemref idref="toc"/><itemref idref="ch1"/><itemref idref="ch2"/></spine>
</package>'''

NCX = '''<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>
<navPoint id="n1"><navLabel><text>The Station</text></navLabel><content src="ch1.xhtml#c1"/></navPoint>
<navPoint id="n2"><navLabel><text>The Lamps</text></navLabel><content src="Chapter%202.xhtml#c2"/></navPoint>
</navMap></ncx>'''

CONTAINER = '''<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'''


def write(name, files):
    with zipfile.ZipFile(HERE / name, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip')
        z.writestr(zipfile.ZipInfo('META-INF/container.xml', (2026, 12, 6, 0, 0, 0)), CONTAINER)
        for n, data in files.items():
            z.writestr(zipfile.ZipInfo('OEBPS/' + n, (2026, 12, 6, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)


QUIRKS = {
    'content.opf': OPF, 'toc.ncx': NCX, 'style.css': CSS, 'toc.xhtml': TOC,
    'ch1.xhtml': CH1.encode('cp1252'), 'Chapter%202.xhtml': CH2,
}
write('quirks.epub', QUIRKS)


def write64(name, files):
    """Stored entries, with 0xffffffff in every 32-bit size and offset and the real ones in ZIP64."""
    import struct, zlib
    out, cdir = bytearray(), bytearray()
    entries = [('mimetype', b'application/epub+zip'), ('META-INF/container.xml', CONTAINER.encode())]
    entries += [('OEBPS/' + n, d if isinstance(d, bytes) else d.encode()) for n, d in files.items()]
    for n, d in entries:
        nb, crc, off = n.encode(), zlib.crc32(d), len(out)
        extra = struct.pack('<HHQQ', 1, 16, len(d), len(d))
        out += struct.pack('<IHHHHHIIIHH', 0x04034b50, 45, 0, 0, 0, 0x21, crc, 0xffffffff, 0xffffffff, len(nb), len(extra)) + nb + extra + d
        cext = struct.pack('<HHQQQ', 1, 24, len(d), len(d), off)
        cdir += struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 45, 45, 0, 0, 0, 0x21, crc, 0xffffffff, 0xffffffff,
                            len(nb), len(cext), 0, 0, 0, 0, 0xffffffff) + nb + cext
    cd_off, z64 = len(out), len(out) + len(cdir)
    out += cdir
    out += struct.pack('<IQHHIIQQQQ', 0x06064b50, 44, 45, 45, 0, 0, len(entries), len(entries), len(cdir), cd_off)
    out += struct.pack('<IIQI', 0x07064b50, 0, z64, 1)
    out += struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, 0xffff, 0xffff, 0xffffffff, 0xffffffff, 0)
    (HERE / name).write_bytes(bytes(out))


write64('zip64.epub', QUIRKS)
with zipfile.ZipFile(HERE / 'Quirks.epub.zip', 'w') as z:
    with zipfile.ZipFile(HERE / 'quirks.epub') as q:
        for i in q.infolist():
            z.writestr(zipfile.ZipInfo('Quirks.epub/' + i.filename, (2026, 12, 6, 0, 0, 0)), q.read(i), zipfile.ZIP_DEFLATED)

AR = ('<p>هذا نص عربي يقرأ من اليمين '
      'إلى اليسار، فقرة {n}.</p>')
RTL_DOC = '''<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="ar" lang="ar" dir="rtl"><head><title>1</title></head><body>
<h1>الفصل الأول</h1>
''' + '\n'.join(AR.format(n=i) for i in range(1, 9)) + '\n</body></html>'
write('rtl.epub', {
    'content.opf': OPF.replace('<dc:title>Quirks</dc:title>', '<dc:title>كتاب</dc:title>')
    .replace('<dc:language>en</dc:language>', '<dc:language>ar</dc:language>')
    .replace('<spine toc="ncx">', '<spine toc="ncx" page-progression-direction="rtl">')
    .replace('<itemref idref="toc"/><itemref idref="ch1"/><itemref idref="ch2"/>', '<itemref idref="ch1"/>'),
    'toc.ncx': NCX, 'ch1.xhtml': RTL_DOC, 'toc.xhtml': '', 'Chapter%202.xhtml': '', 'style.css': '',
})

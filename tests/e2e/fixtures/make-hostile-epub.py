"""Regenerates hostile.epub, the 2.5.1 fixture for EPUB sanitising: scripts, frames, objects,
event handlers, javascript: links, remote pictures and CSS, a scripted SVG picture, and a
chapter <style> that must not reach the next chapter. Standard library only.
Usage: python3 tests/e2e/fixtures/make-hostile-epub.py"""
import zipfile
from pathlib import Path

OUT = Path(__file__).with_name('hostile.epub')
PWN = "window.top.__pwned = (window.top.__pwned || 0) + 1"


def doc(title, head, body):
    return f'''<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>{title}</title>{head}</head>
<body onload="{PWN}">
{body}
</body></html>'''


CH1 = doc('One', f'''<script>{PWN}</script>
<style>@import url("https://evil.example/a.css"); .big {{ font-size: 2em; }} body {{ background: url("https://evil.example/b.png"); }}</style>
<link rel="stylesheet" href="https://evil.example/c.css"/>''', f'''<h1>Chapter One: Hostile</h1>
<p>The first paragraph is safe to read and long enough to be a paragraph of a book.</p>
<p onclick="{PWN}" onmouseover="{PWN}">A paragraph with handlers on it, read as plain words.</p>
<p>A <a href="javascript:{PWN}">link to a script</a> and a <a href="https://evil.example/x">remote link</a>.</p>
<script>{PWN}</script>
<iframe src="https://evil.example/frame"></iframe>
<iframe srcdoc="&lt;script&gt;{PWN}&lt;/script&gt;"></iframe>
<object data="https://evil.example/o.swf"></object>
<embed src="https://evil.example/e.swf"/>
<img src="missing.png" onerror="{PWN}" alt=""/>
<img src="https://evil.example/remote.png" alt=""/>
<img src="../images/evil.svg" alt=""/>
<svg xmlns="http://www.w3.org/2000/svg"><script>{PWN}</script></svg>
<p class="big">Only big in chapter one</p>
<p>The last paragraph of chapter one ends here.</p>''')
CH2 = doc('Two', '', '''<h1>Chapter Two: After</h1>
<p class="big">Not big in chapter two</p>
<p>Chapter two goes on in the ordinary way, with words and nothing else.</p>''')
SVG = f'''<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" onload="{PWN}"><script>{PWN}</script><rect width="40" height="40" fill="#b07828"/></svg>'''
NAV = '''<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head>
<body><nav epub:type="toc"><ol>
<li><a href="text/ch1.xhtml">Chapter One: Hostile</a></li>
<li><a href="javascript:void(0)">Chapter Two: After</a></li>
</ol></nav></body></html>'''
OPF = '''<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">owl-hostile</dc:identifier><dc:title>The Hostile Book</dc:title>
<dc:creator>Owl Fixtures</dc:creator><dc:language>en</dc:language>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="evil" href="images/evil.svg" media-type="image/svg+xml"/>
<item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml" properties="scripted"/>
<item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
</manifest>
<spine><itemref idref="ch1"/><itemref idref="ch2"/></spine>
</package>'''

with zipfile.ZipFile(OUT, 'w') as z:
    z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip')  # stored, first
    d = zipfile.ZIP_DEFLATED
    z.writestr('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>', d)
    z.writestr('OEBPS/content.opf', OPF, d)
    z.writestr('OEBPS/nav.xhtml', NAV, d)
    z.writestr('OEBPS/images/evil.svg', SVG, d)
    for n, t in [('ch1', CH1), ('ch2', CH2)]:
        z.writestr(f'OEBPS/text/{n}.xhtml', t, d)
print('wrote', OUT)

/**
 * 2.5: an EPUB read into the same book blocks Spread sets from a PDF (extract.ts), so an EPUB
 * gets every part of Spread as it is: Literata, justified and hyphenated lines, chapter openers,
 * themes, text sizes, page turns, the riffle, Look up and the saved place.
 *
 * An EPUB has no pages, so Owl makes them: each spine document is cut, between blocks, into pages
 * of about a screen of text at the default size (PAGE_CHARS). They're what the folio, scrubber,
 * chapter menu and saved place count in, and they don't move with the text size or the screen, so
 * "page 112" is always the same words, like a print edition's page numbers (a bigger text size
 * shows a page over two screens, with leaf dots, as a PDF page does). A block's y0/y1 are its
 * share of its page's characters, so a page + fraction (Classic's position) works for an EPUB too.
 */
import type { OutlineItem } from '../../components/readerTypes';
import type { Block, PageFlow, Run, TextBlock } from '../spread/extract';
import { openZip, type Zip } from './zip';

/** About a phone screen of text at the default size: the unit Owl numbers an EPUB's pages in. */
export const PAGE_CHARS = 600;
/** A picture counts as this many characters of a page. */
const FIG_CHARS = 300;

export interface EpubMeta {
  title?: string;
  author?: string;
  lang: string;
  /** the cover image's path in the ZIP */
  cover?: string;
  /** 2.7.5.2: the book's text runs right to left (Arabic, Hebrew, Persian, Urdu) */
  rtl?: boolean;
}

export interface EpubBook extends EpubMeta {
  flows: PageFlow[];
  outline: OutlineItem[];
  /** the first page of each spine document: a new document starts a new page of the book */
  starts: number[];
  /** 2.5.1: a fingerprint of how this book is cut into pages (H3 in docs/audits/2.5-audit.md).
   * Pages are derived (PAGE_CHARS, the parser), so a saved page or clip is only good while this
   * matches the one it was saved with. */
  flow: string;
  /** a picture's size, loaded once (null: missing or not an image) */
  size(path: string): Promise<{ w: number; h: number } | null>;
  /** a picture as a blob URL, kept until dispose */
  url(path: string): Promise<string | null>;
  dispose(): void;
}

// ---------------------------------------------------------------- the package

const EPUB_NS = 'http://www.idpf.org/2007/ops';

const parseXml = (s: string, type: DOMParserSupportedType = 'application/xml') => {
  const d = new DOMParser().parseFromString(s, type);
  return d.getElementsByTagName('parsererror').length && type !== 'text/html' ? null : d;
};
/** Elements by local name, whatever their namespace prefix (dc:title, opf:item). */
const byName = (root: Document | Element, name: string) =>
  [...root.getElementsByTagName('*')].filter((e) => e.localName === name);
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
/** A path relative to `base`'s folder, normalised (../, ./, %20). */
export function resolve(base: string, href: string): string {
  const clean = href.split('#')[0];
  let path: string;
  try {
    path = decodeURIComponent(clean);
  } catch {
    path = clean;
  }
  const parts = (path.startsWith('/') ? path.slice(1) : dirOf(base) + path).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

interface Item {
  id: string;
  href: string; // resolved
  type: string;
  props: string;
}
interface Package extends EpubMeta {
  zip: Zip;
  opf: string;
  items: Map<string, Item>;
  spine: Item[];
  nav?: Item;
  ncx?: Item;
}

async function readPackage(buf: ArrayBuffer): Promise<Package> {
  const zip = openZip(buf);
  // DRM (Adobe, Apple, Kindle's own) encrypts the chapters; only fonts may be obfuscated
  const enc = await zip.text('META-INF/encryption.xml');
  if (enc && /URI="[^"]+\.x?html?"/i.test(enc)) throw new Error('DRM');
  const container = await zip.text('META-INF/container.xml');
  let opf = container ? parseXml(container) && byName(parseXml(container)!, 'rootfile')[0]?.getAttribute('full-path') : null;
  opf ??= zip.names.find((n) => n.toLowerCase().endsWith('.opf')) ?? null;
  const opfText = opf ? await zip.text(opf) : null;
  const pkg = opfText ? parseXml(opfText) : null;
  if (!opf || !pkg) throw new Error('No package document');
  const items = new Map<string, Item>();
  for (const e of byName(pkg, 'item')) {
    const id = e.getAttribute('id') ?? '';
    const href = e.getAttribute('href');
    if (!href) continue;
    items.set(id, {
      id,
      href: resolve(opf, href),
      type: (e.getAttribute('media-type') ?? '').toLowerCase(),
      props: e.getAttribute('properties') ?? '',
    });
  }
  const spineEl = byName(pkg, 'spine')[0];
  const spine = byName(pkg, 'itemref')
    .map((r) => items.get(r.getAttribute('idref') ?? ''))
    .filter((i): i is Item => !!i && /html|xml/.test(i.type));
  const text = (name: string) => byName(pkg, name)[0]?.textContent?.replace(/\s+/g, ' ').trim() || undefined;
  const full = (text('language') ?? 'en').toLowerCase();
  const lang = full.slice(0, 2);
  const all = [...items.values()];
  const images = all.filter((i) => i.type.startsWith('image/'));
  const metaCover = byName(pkg, 'meta')
    .find((m) => m.getAttribute('name') === 'cover')
    ?.getAttribute('content');
  const cover =
    all.find((i) => /\bcover-image\b/.test(i.props))?.href ??
    (metaCover && (items.get(metaCover)?.href ?? images.find((i) => i.href.endsWith(metaCover))?.href)) ??
    images.find((i) => /cover/i.test(i.id) || /cover/i.test(i.href))?.href;
  return {
    zip,
    opf,
    items,
    spine,
    nav: all.find((i) => /\bnav\b/.test(i.props)),
    ncx: items.get(spineEl?.getAttribute('toc') ?? '') ?? all.find((i) => i.type === 'application/x-dtbncx+xml'),
    title: text('title'),
    author: text('creator'),
    lang: /^[a-z]{2}$/.test(lang) ? lang : 'en',
    cover: cover || undefined,
    // a right-to-left script, by language (page-progression-direction alone also means Japanese
    // and Chinese set vertically, which still read left to right here)
    rtl:
      /^(ar|he|iw|fa|ur|yi|ps|sd|ug|dv|ckb)\b/.test(full) ||
      (spineEl?.getAttribute('page-progression-direction') === 'rtl' && !/^(ja|zh|ko)\b/.test(full)),
  };
}

/** For the library: title, author and the cover picture, without reading the chapters. */
export async function epubMeta(buf: ArrayBuffer): Promise<EpubMeta & { coverBytes?: Uint8Array; coverType?: string }> {
  const p = await readPackage(buf);
  let cover = p.cover;
  if (!cover && p.spine[0]) {
    // no cover named: the first picture of the first document (a cover page)
    const first = await p.zip.text(p.spine[0].href);
    const doc = first ? parseDoc(first) : null;
    const img = doc && [...doc.getElementsByTagName('*')].find((e) => e.localName === 'img' || e.localName === 'image');
    const src = img && (img.getAttribute('src') ?? img.getAttribute('href') ?? img.getAttribute('xlink:href'));
    if (src) cover = resolve(p.spine[0].href, src);
  }
  const coverBytes = cover ? ((await p.zip.bytes(cover)) ?? undefined) : undefined;
  const coverType = [...p.items.values()].find((i) => i.href === cover)?.type;
  return { title: p.title, author: p.author, lang: p.lang, cover, coverBytes, coverType };
}

function parseDoc(s: string): Document {
  // XHTML first (the format); a sloppy file that isn't well-formed XML still reads as HTML
  return parseXml(s, 'application/xhtml+xml') ?? new DOMParser().parseFromString(s, 'text/html');
}

// ---------------------------------------------------------------- styles the book's CSS gives

interface ClassStyle {
  center?: boolean;
  i?: boolean;
  b?: boolean;
  hide?: boolean;
  /** font size relative to the body, from em, % or rem */
  size?: number;
  /** a block that sets its lines apart (verse) */
  pre?: boolean;
  /** 2.7.5.2: a list's marks (list-style-type: none, decimal, lower-alpha, …) */
  list?: string;
}
type Styles = Map<string, ClassStyle>;

function readCss(css: string, into: Styles) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = rule.exec(clean); m; m = rule.exec(clean)) {
    const body = m[2].toLowerCase();
    const st: ClassStyle = {};
    if (/text-align\s*:\s*center/.test(body)) st.center = true;
    if (/font-style\s*:\s*(italic|oblique)/.test(body)) st.i = true;
    if (/font-weight\s*:\s*(bold|[6-9]00)/.test(body)) st.b = true;
    if (/display\s*:\s*none/.test(body)) st.hide = true;
    if (/white-space\s*:\s*pre/.test(body)) st.pre = true;
    const size = fontSize(body);
    if (size) st.size = size;
    const ls = /list-style(?:-type)?\s*:\s*([a-z-]+)/.exec(body);
    if (ls) st.list = ls[1];
    if (!Object.keys(st).length) continue;
    for (const sel of m[1].split(',')) {
      // only plain class selectors (p.center, .center, div.x .center's last class)
      const last =
        sel
          .trim()
          .split(/[\s>+~]+/)
          .pop() ?? '';
      if (/[:[]/.test(last)) continue;
      const [tag, ...cls] = last.split('.');
      for (const c of cls) into.set(c, { ...into.get(c), ...st });
      // 2.7.5.2: a list's marks set for the tag alone (ol { list-style-type: none }); `ol > li` or
      // `nav ol` depend on where the list is, so they aren't kept…
      if (!cls.length && st.list && /^(ol|ul|li)$/i.test(tag)) {
        const k = `<${tag.toLowerCase()}>`;
        if (sel.trim().toLowerCase() === tag.toLowerCase()) into.set(k, { ...into.get(k), list: st.list });
        // …but one that brings marks back there (li { none } then ul > li { disc }) undoes the tag's
        else if (st.list !== 'none') into.delete(k);
      }
    }
  }
}

/** 2.7.5.2: a font size relative to the body: em, rem, %, px and pt (of 16 px), and the keywords. */
function fontSize(body: string): number | undefined {
  const m = /font-size\s*:\s*(?:([\d.]+)\s*(em|rem|%|px|pt)|(xx-large|x-large|large|xxx-large))/.exec(body);
  if (!m) return undefined;
  if (m[3]) return { large: 1.2, 'x-large': 1.5, 'xx-large': 2, 'xxx-large': 3 }[m[3]];
  const v = +m[1];
  if (!Number.isFinite(v) || v <= 0) return undefined;
  return m[2] === '%' ? v / 100 : m[2] === 'px' ? v / 16 : m[2] === 'pt' ? v / 12 : v;
}

const ROMAN: Array<[number, string]> = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];
/** 2.7.5.2: a list item's mark in its list's style ('' for none). */
export function listMark(style: string, n: number): string {
  const roman = (k: number) => {
    let out = '';
    for (const [v, r] of ROMAN)
      while (k >= v) {
        out += r;
        k -= v;
      }
    return out;
  };
  const alpha = (k: number) => {
    let out = '';
    for (; k > 0; k = Math.floor((k - 1) / 26)) out = String.fromCharCode(97 + ((k - 1) % 26)) + out;
    return out;
  };
  switch (style) {
    case 'none':
      return '';
    case 'disc':
    case 'circle':
    case 'square':
      return '\u2022 ';
    case 'lower-alpha':
    case 'lower-latin':
      return `${alpha(n)}. `;
    case 'upper-alpha':
    case 'upper-latin':
      return `${alpha(n).toUpperCase()}. `;
    case 'lower-roman':
      return `${roman(n)}. `;
    case 'upper-roman':
      return `${roman(n).toUpperCase()}. `;
    default:
      return `${n}. `;
  }
}
const TYPE_ATTR: Record<string, string> = {
  a: 'lower-alpha',
  A: 'upper-alpha',
  i: 'lower-roman',
  I: 'upper-roman',
  '1': 'decimal',
};

// ---------------------------------------------------------------- documents into blocks

interface Style {
  i?: 1;
  b?: 1;
  sup?: 1;
  center?: boolean;
  pre?: boolean;
}
type Kind = 'p' | 'h' | 'note' | 'cap';
interface Draft {
  block: Block;
  /** heading tag number (1–6), turned into a level for the whole book */
  tag?: number;
  chars: number;
  ids: string[];
}

const SKIP = new Set([
  'script',
  'style',
  'head',
  'title',
  'noscript',
  'template',
  'math',
  'object',
  'iframe',
  'video',
  'audio',
  // 2.7.5.2: a canvas's fallback is "your reading system does not support canvas"; an epub:switch's
  // cases are markup Owl can't show (its default is read)
  'canvas',
  'case',
]);
const BLOCK = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'blockquote',
  'pre',
  'li',
  'ul',
  'ol',
  'dl',
  'dt',
  'dd',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'caption',
  'address',
  'center',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'body',
  'hgroup',
  'details',
  'summary',
]);
const NOTE = /\b(footnote|endnote|rearnote|note)\b/;

const listStyleAttr = (style: string) => /list-style(?:-type)?\s*:\s*([a-z-]+)/.exec(style)?.[1];

const epubType = (e: Element) => e.getAttributeNS(EPUB_NS, 'type') ?? e.getAttribute('epub:type') ?? e.getAttribute('role') ?? '';

/** One spine document's blocks, with the ids that start each (for the contents' links). */
function readDoc(doc: Document, path: string, styles: Styles): { drafts: Draft[]; pics: string[] } {
  const drafts: Draft[] = [];
  const pics: string[] = [];
  let runs: Run[] = [];
  let open: { k: Kind; center?: boolean; tag?: number; line?: boolean } | null = null;
  let ids: string[] = [];
  /** a <br> (or a line of verse) just ended a block: the next one runs on under it */
  let brk = false;
  /** 2.7.5.2: a list item's mark, set before its first words (an <li> often holds a <p>) */
  let mark = '';
  const flush = () => {
    if (!open) return;
    const k = open;
    open = null;
    // collapse white space across runs, trimmed at the block's ends
    const out: Run[] = [];
    let prevSpace = true;
    for (const r of runs) {
      let t = r.t.replace(/[\s\u00a0]+/g, (s) => (s.includes('\u00a0') && !/[\n\t ]/.test(s) ? '\u00a0' : ' '));
      if (prevSpace) t = t.replace(/^ /, '');
      if (!t) continue;
      prevSpace = t.endsWith(' ');
      const last = out[out.length - 1];
      if (last && last.i === r.i && last.b === r.b && last.sup === r.sup) last.t += t;
      else out.push({ ...r, t });
    }
    runs = [];
    while (out.length && / $/.test(out[out.length - 1].t)) {
      const l = out[out.length - 1];
      l.t = l.t.replace(/ $/, '');
      if (!l.t) out.pop();
    }
    const text = out.map((r) => r.t).join('');
    if (!text.trim()) return;
    const tb: TextBlock = { k: k.k, runs: out, y0: 0, y1: 0, indent: true };
    if (k.center) tb.center = true;
    if (k.line && k.k === 'p') tb.line = 1;
    drafts.push({ block: tb, tag: k.tag, chars: text.length, ids });
    ids = [];
  };
  const add = (t: string, st: Style, k: { k: Kind; center?: boolean; tag?: number }) => {
    if (!open) {
      open = { ...k, center: k.center ?? st.center, line: brk };
      brk = false;
      if (mark) {
        runs.push({ t: mark });
        open.center = false;
        mark = '';
      }
    }
    runs.push({ t, ...(st.i && { i: 1 }), ...(st.b && { b: 1 }), ...(st.sup && { sup: 1 }) } as Run);
  };
  const pic = (src: string | null) => {
    if (!src || /^data:|^https?:/i.test(src)) return;
    flush();
    const href = resolve(path, src);
    pics.push(href);
    drafts.push({ block: { k: 'fig', x0: 0, y0: 0, x1: 1, y1: 0, src: href }, chars: FIG_CHARS, ids });
    ids = [];
  };

  const walk = (node: Node, st: Style, k: { k: Kind; center?: boolean; tag?: number }, list?: { n: number; style: string }) => {
    if (node.nodeType === 3) {
      const t = (node as Text).data;
      if (st.pre && t.includes('\n')) {
        // verse and preformatted lines: each line its own block
        t.split('\n').forEach((line, i) => {
          if (i > 0) {
            flush();
            brk = true;
          }
          if (line.trim()) add(line, st, k);
        });
      } else if (t) {
        if (!open && !t.trim()) return;
        add(t, st, k);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const e = node as Element;
    // an HTML-parsed document keeps the prefix in the name (epub:switch)
    const tag = e.localName.toLowerCase().replace(/^epub:/, '');
    if (SKIP.has(tag)) return;
    const type = epubType(e);
    // a print edition's page number marker, or something hidden: not part of the text
    if (/pagebreak/.test(type) || e.getAttribute('hidden') !== null) return;
    const style = (e.getAttribute('style') ?? '').toLowerCase();
    if (/display\s*:\s*none/.test(style)) return;
    const cls = (e.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    const cs: ClassStyle = {};
    for (const c of cls) Object.assign(cs, styles.get(c));
    if (cs.hide) return;
    const id = e.getAttribute('id');
    if (id) ids.push(id);

    if (tag === 'img' || tag === 'image') {
      const src = e.getAttribute('src') ?? e.getAttribute('href') ?? e.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      // a picture as small as a letter (a dingbat, a drop cap's picture) isn't a figure
      const h = parseFloat(e.getAttribute('height') ?? '');
      if (Number.isFinite(h) && h > 0 && h < 24 && tag === 'img') return;
      return pic(src);
    }
    if (tag === 'tspan' && open && !/\s$/.test(runs[runs.length - 1]?.t ?? ' '))
      // 2.7.5.2: SVG text sets each line as a tspan with no space between them
      add(' ', st, k);
    if (tag === 'br') {
      flush();
      brk = true;
      return;
    }
    if (tag === 'hr') {
      flush();
      drafts.push({ block: { k: 'p', runs: [{ t: '*\u2003*\u2003*' }], y0: 0, y1: 0, center: true }, chars: 5, ids });
      ids = [];
      return;
    }
    const next: Style = { ...st };
    if (
      tag === 'i' ||
      tag === 'em' ||
      tag === 'cite' ||
      tag === 'var' ||
      tag === 'dfn' ||
      cs.i ||
      /font-style\s*:\s*italic/.test(style)
    )
      next.i = 1;
    if (tag === 'b' || tag === 'strong' || cs.b || /font-weight\s*:\s*(bold|[6-9]00)/.test(style)) next.b = 1;
    if (tag === 'sup' || (tag === 'a' && /noteref/.test(type))) next.sup = 1;
    if (cs.pre || tag === 'pre' || /white-space\s*:\s*pre/.test(style)) next.pre = true;
    const centred =
      cs.center || /text-align\s*:\s*center/.test(style) || e.getAttribute('align') === 'center' || tag === 'center';

    if (!BLOCK.has(tag)) {
      // inline: a footnote mark's number stays a superscript, nothing else
      for (const c of e.childNodes) walk(c, next, k, list);
      return;
    }
    flush();
    brk = false;
    let kk: { k: Kind; center?: boolean; tag?: number } = { k: 'p', center: centred || undefined };
    const h = /^h([1-6])$/.exec(tag);
    if (h) kk = { k: 'h', tag: +h[1], center: centred || undefined };
    else if (tag === 'figcaption' || tag === 'caption' || cls.some((c) => /caption/i.test(c)))
      kk = { k: 'cap', center: centred || undefined };
    else if (
      (tag === 'aside' || tag === 'section' || tag === 'div' || tag === 'li' || tag === 'p') &&
      NOTE.test(type) &&
      !/noteref/.test(type)
    )
      kk = { k: 'note' };
    else if (k.k === 'note' || k.k === 'cap') kk = { k: k.k, center: centred || k.center };
    else if (cs.size && cs.size >= 1.25 && (e.textContent ?? '').trim().length < 120 && !e.querySelector?.('p,div'))
      // a title set by its class's size (p.chapter-title { font-size: 1.6em })
      kk = { k: 'h', tag: cs.size >= 1.6 ? 1 : cs.size >= 1.4 ? 2 : 3, center: centred || undefined };
    else if (k.center && !centred && tag !== 'body') kk = { k: 'p', center: true };
    if (tag === 'li') {
      // 2.7.5.2: no mark where the book has none (a contents list), numbering from `start`/`value`
      const value = parseInt(e.getAttribute('value') ?? '', 10);
      if (list) list.n = Number.isFinite(value) ? value : list.n + 1;
      const own = cs.list ?? styles.get('<li>')?.list ?? listStyleAttr(style);
      mark = listMark(own ?? list?.style ?? 'disc', list?.n ?? 1);
    }
    let sub = list;
    if (tag === 'ol' || tag === 'ul') {
      const start = parseInt(e.getAttribute('start') ?? '', 10);
      const typed = TYPE_ATTR[e.getAttribute('type') ?? ''];
      const inNav = !!e.closest?.('nav') || /\b(toc|landmarks|page-list)\b/.test(type);
      const ls =
        listStyleAttr(style) ??
        cs.list ??
        styles.get(`<${tag}>`)?.list ??
        // EPUB 3: a nav's lists have no marks by default
        (inNav ? 'none' : (typed ?? (tag === 'ol' ? 'decimal' : 'disc')));
      sub = { n: Number.isFinite(start) ? start - 1 : 0, style: ls };
    }
    const cells = tag === 'tr' ? [...e.children].filter((c) => /^t[dh]$/.test(c.localName)) : null;
    if (cells) {
      // a table row: one line, cells set apart
      cells.forEach((c, i) => {
        if (i) add('\u2003', {}, kk);
        for (const n of c.childNodes) walk(n, next, kk, sub);
      });
    } else for (const c of e.childNodes) walk(c, next, kk, sub);
    flush();
    brk = false;
    if (tag === 'li') mark = '';
  };
  const body = doc.body ?? byName(doc, 'body')[0] ?? doc.documentElement;
  if (body) walk(body, {}, { k: 'p' });
  flush();
  return { drafts, pics };
}

// ---------------------------------------------------------------- the whole book

export async function openEpub(buf: ArrayBuffer): Promise<EpubBook> {
  const p = await readPackage(buf);
  const styles: Styles = new Map();
  for (const it of p.items.values()) {
    if (it.type !== 'text/css') continue;
    const css = await p.zip.text(it.href);
    if (css) readCss(css, styles);
  }
  // every spine document's blocks; pages cut between blocks
  const docs: Array<{ path: string; drafts: Draft[] }> = [];
  let rtlDocs = 0;
  for (const it of p.spine) {
    const s = await p.zip.text(it.href);
    if (!s) continue;
    const doc = parseDoc(s);
    // a document's own <style> too, for that document only (2.5.1: it leaked into later ones)
    const own = byName(doc, 'style');
    const st = own.length ? new Map(styles) : styles;
    for (const e of own) readCss(e.textContent ?? '', st);
    if ((doc.body ?? doc.documentElement)?.closest('[dir]')?.getAttribute('dir') === 'rtl') rtlDocs += 1;
    docs.push({ path: it.href, ...readDoc(doc, it.href, st) });
  }
  // heading tags as Spread's three levels: the book's biggest heading is a chapter's title
  const tags = [...new Set(docs.flatMap((d) => d.drafts.map((x) => x.tag).filter((t): t is number => !!t)))].sort();
  const flows: PageFlow[] = [];
  const starts: number[] = [];
  const where = new Map<string, number>(); // `${path}#${id}` (and path alone) -> page
  let cuts = ''; // every page's block sizes, for `flow`
  for (const d of docs) {
    if (!d.drafts.length) continue;
    starts.push(flows.length + 1);
    where.set(d.path, flows.length + 1);
    let page: Draft[] = [];
    let chars = 0;
    const close = () => {
      if (!page.length) return;
      const n = flows.length + 1;
      const total = Math.max(
        1,
        page.reduce((a, x) => a + x.chars, 0),
      );
      let at = 0;
      const blocks = page.map((x) => {
        const b = x.block;
        b.y0 = at / total;
        at += x.chars;
        b.y1 = at / total;
        if (b.k === 'h' && x.tag) b.level = Math.min(3, tags.indexOf(x.tag) + 1);
        for (const id of x.ids) where.set(`${d.path}#${id}`, n);
        return b;
      });
      flows.push({ page: n, blocks });
      cuts += `${page.map((x) => x.chars).join(',')};`;
      page = [];
      chars = 0;
    };
    for (const [i, x] of d.drafts.entries()) {
      // a page ends between blocks, never after a heading (it stays with what it heads)
      const prev = page[page.length - 1];
      if (page.length && chars + x.chars > PAGE_CHARS && prev?.block.k !== 'h' && i > 0) close();
      page.push(x);
      chars += x.chars;
    }
    close();
  }
  if (!flows.length) throw new Error('This EPUB has no text');

  const pageOf = (href: string, base: string) => {
    const path = resolve(base, href);
    const frag = href.includes('#') ? href.slice(href.indexOf('#') + 1) : '';
    return (frag && where.get(`${path}#${frag}`)) || where.get(path) || 0;
  };
  const outline = await readToc(p, pageOf);

  const sizes = new Map<string, Promise<{ w: number; h: number } | null>>();
  const urls = new Map<string, Promise<string | null>>();
  const made: string[] = [];
  const url = (path: string) => {
    let u = urls.get(path);
    if (!u) {
      u = p.zip.bytes(path).then((b) => {
        if (!b) return null;
        const type = [...p.items.values()].find((i) => i.href === path)?.type || typeOf(path);
        const s = URL.createObjectURL(new Blob([b as BlobPart], { type }));
        made.push(s);
        return s;
      });
      urls.set(path, u);
    }
    return u;
  };
  const size = (path: string) => {
    let s = sizes.get(path);
    if (!s) {
      s = url(path).then((u) =>
        !u
          ? null
          : new Promise<{ w: number; h: number } | null>((res) => {
              const img = new Image();
              img.onload = () => res(img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null);
              img.onerror = () => res(null);
              img.src = u;
            }),
      );
      sizes.set(path, s);
    }
    return s;
  };
  return {
    title: p.title,
    author: p.author,
    lang: p.lang,
    cover: p.cover,
    rtl: p.rtl || rtlDocs > docs.length / 2,
    flows,
    outline,
    starts,
    flow: fingerprint(cuts),
    size,
    url,
    dispose: () => made.forEach((u) => URL.revokeObjectURL(u)),
  };
}

/** FNV-1a, as 8 hex digits */
function fingerprint(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

const typeOf = (path: string) =>
  /\.png$/i.test(path)
    ? 'image/png'
    : /\.gif$/i.test(path)
      ? 'image/gif'
      : /\.svg$/i.test(path)
        ? 'image/svg+xml'
        : /\.webp$/i.test(path)
          ? 'image/webp'
          : 'image/jpeg';

/** The book's contents (EPUB 3 nav, else EPUB 2 NCX), two levels deep, as Owl's chapters. */
async function readToc(p: Package, pageOf: (href: string, base: string) => number): Promise<OutlineItem[]> {
  const out: OutlineItem[] = [];
  const push = (title: string, page: number, depth: number) => {
    const t = title.replace(/\s+/g, ' ').trim();
    if (t && page && depth <= 1) out.push({ title: t, page, depth });
  };
  if (p.nav) {
    const s = await p.zip.text(p.nav.href);
    const doc = s ? parseDoc(s) : null;
    const navs = doc ? byName(doc, 'nav') : [];
    const toc = navs.find((n) => /\btoc\b/.test(epubType(n))) ?? navs[0];
    const walk = (ol: Element, depth: number) => {
      for (const li of [...ol.children].filter((c) => c.localName === 'li')) {
        const a = [...li.children].find((c) => c.localName === 'a' || c.localName === 'span');
        const href = a?.getAttribute('href');
        if (a && href) push(a.textContent ?? '', pageOf(href, p.nav!.href), depth);
        const sub = [...li.children].find((c) => c.localName === 'ol' || c.localName === 'ul');
        if (sub) walk(sub, depth + 1);
      }
    };
    const ol = toc && [...toc.getElementsByTagName('*')].find((c) => c.localName === 'ol' || c.localName === 'ul');
    if (ol) walk(ol, 0);
  }
  if (!out.length && p.ncx) {
    const s = await p.zip.text(p.ncx.href);
    const doc = s ? parseXml(s) : null;
    const map = doc && byName(doc, 'navMap')[0];
    const walk = (el: Element, depth: number) => {
      for (const np of [...el.children].filter((c) => c.localName === 'navPoint')) {
        const label = [...np.children].find((c) => c.localName === 'navLabel')?.textContent ?? '';
        const src = [...np.children].find((c) => c.localName === 'content')?.getAttribute('src');
        if (src) push(label, pageOf(src, p.ncx!.href), depth);
        walk(np, depth + 1);
      }
    };
    if (map) walk(map, 0);
  }
  // in reading order, one entry per page and depth (a contents can list a page twice)
  const seen = new Set<string>();
  return out
    .filter((o) => {
      const k = `${o.page}|${o.depth}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.page - b.page || a.depth - b.depth);
}

export const isEpub = (name: string, type?: string) => /\.epub$/i.test(name) || type === 'application/epub+zip';

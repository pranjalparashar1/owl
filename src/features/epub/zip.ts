/**
 * 2.5: just enough ZIP to read an EPUB: the central directory, stored and deflated entries.
 * Inflating is the browser's own DecompressionStream ('deflate-raw', iOS 16.4+), so there's no
 * library to ship. Entries are read on demand; nothing is unpacked up front.
 * 2.7.5.2: ZIP64, a missing central directory, a book zipped as a folder, and inflate.ts where the
 * browser has no 'deflate-raw' (iOS before 16.4).
 */
export interface Zip {
  names: string[];
  has(name: string): boolean;
  bytes(name: string): Promise<Uint8Array | null>;
  text(name: string): Promise<string | null>;
}

interface Entry {
  method: number;
  /** compressed size */
  size: number;
  /** uncompressed size (0: not known) */
  full: number;
  local: number;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const latin1 = new TextDecoder('latin1');
/** a file name: UTF-8, or the old DOS code page some Windows zippers still write */
const nameOf = (b: Uint8Array) => {
  try {
    return utf8.decode(b);
  } catch {
    return latin1.decode(b);
  }
};

/** 2.7.5.2: entries from the central directory, ZIP64 included (0xffffffff sizes and offsets). */
function central(u8: Uint8Array, dv: DataView): Map<string, Entry> | null {
  // end of central directory: the last 0x06054b50 within the final 64 KB + 22 bytes
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  let count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  // ZIP64: the locator just before the end record points at the 64-bit end record
  if ((count === 0xffff || p === 0xffffffff) && eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50) {
    const z = Number(dv.getBigUint64(eocd - 12, true));
    if (z + 56 <= u8.length && dv.getUint32(z, true) === 0x06064b50) {
      count = Number(dv.getBigUint64(z + 32, true));
      p = Number(dv.getBigUint64(z + 48, true));
    }
  }
  const entries = new Map<string, Entry>();
  for (let k = 0; k < count && p + 46 <= u8.length; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    let size = dv.getUint32(p + 20, true);
    let full = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extra = dv.getUint16(p + 30, true);
    const comment = dv.getUint16(p + 32, true);
    let local = dv.getUint32(p + 42, true);
    const name = nameOf(u8.subarray(p + 46, p + 46 + nameLen));
    // ZIP64 extra field (0x0001): the 64-bit values, only for those set to 0xffffffff, in this order
    for (let x = p + 46 + nameLen, end = x + extra; x + 4 <= end;) {
      const id = dv.getUint16(x, true);
      const len = dv.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        const big = () => {
          const v = q + 8 <= x + 4 + len ? Number(dv.getBigUint64(q, true)) : 0;
          q += 8;
          return v;
        };
        if (full === 0xffffffff) full = big();
        if (size === 0xffffffff) size = big();
        if (local === 0xffffffff) local = big();
      }
      x += 4 + len;
    }
    entries.set(name, { method, size, full, local });
    p += 46 + nameLen + extra + comment;
  }
  return entries.size ? entries : null;
}

/**
 * 2.7.5.2: entries from the local headers, front to back, for a ZIP whose central directory is
 * missing or cut off (an interrupted download, a broken converter). An entry written with a data
 * descriptor (sizes after its data) runs to the next header.
 */
function scan(u8: Uint8Array, dv: DataView): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  const next = (from: number) => {
    for (let i = from; i + 4 <= u8.length; i++)
      if (u8[i] === 0x50 && u8[i + 1] === 0x4b && (u8[i + 2] === 3 || u8[i + 2] === 1) && u8[i + 3] === u8[i + 2] + 1) return i;
    return u8.length;
  };
  let p = 0;
  while (p + 30 <= u8.length && dv.getUint32(p, true) === 0x04034b50) {
    const flags = dv.getUint16(p + 6, true);
    const method = dv.getUint16(p + 8, true);
    let size = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const start = p + 30 + nameLen + dv.getUint16(p + 28, true);
    const name = nameOf(u8.subarray(p + 30, p + 30 + nameLen));
    let after: number;
    if (flags & 8 || size === 0xffffffff) {
      const end = next(start);
      // the descriptor: [signature] crc, compressed size, full size
      size = end - start - (end >= start + 16 && dv.getUint32(end - 16, true) === 0x08074b50 ? 16 : 12);
      after = end;
    } else after = start + size;
    if (size >= 0 && start + size <= u8.length) entries.set(name, { method, size, full: 0, local: p });
    if (after <= p) break;
    p = after;
  }
  return entries;
}

let nativeRaw: boolean | null = null;
/** the browser inflates raw DEFLATE itself (iOS 16.4+) */
const hasNative = () =>
  (nativeRaw ??= (() => {
    try {
      new DecompressionStream('deflate-raw');
      return true;
    } catch {
      return false;
    }
  })());

export function openZip(buf: ArrayBuffer): Zip {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let entries = central(u8, dv) ?? scan(u8, dv);
  if (!entries.size) throw new Error('Not a ZIP file');
  // 2.7.5.2: an EPUB that was a folder (Apple Books keeps them so) and got zipped on the way, by the
  // Files app, Safari's upload or a Mac's Compress: everything sits under "Book.epub/"
  const names = [...entries.keys()].filter((n) => !n.startsWith('__MACOSX/'));
  if (!names.some((n) => /^meta-inf\/container\.xml$/i.test(n))) {
    const inner = names.find((n) => /^[^/]+\/meta-inf\/container\.xml$/i.test(n));
    if (inner) {
      const root = inner.slice(0, inner.indexOf('/') + 1);
      entries = new Map([...entries].filter(([n]) => n.startsWith(root)).map(([n, e]) => [n.slice(root.length), e]));
    }
  }
  // some tools write names percent-encoded or with a different case: look those up too
  const lower = new Map([...entries.keys()].map((n) => [n.toLowerCase(), n]));
  const look = (n: string) => entries.get(n) ?? entries.get(lower.get(n.toLowerCase()) ?? '');
  const find = (name: string) => {
    const n = name.replace(/^\/+/, '');
    // 2.7.5.2: a name stored percent-encoded ("Chapter%201.xhtml") for an href that was decoded
    let alt: string | undefined;
    try {
      alt = encodeURI(n);
    } catch {
      alt = undefined;
    }
    return look(n) ?? (alt ? look(alt) : undefined) ?? null;
  };
  const bytes = async (name: string): Promise<Uint8Array | null> => {
    const e = find(name);
    if (!e) return null;
    const lp = e.local;
    if (lp + 30 > u8.length || dv.getUint32(lp, true) !== 0x04034b50) return null;
    const start = lp + 30 + dv.getUint16(lp + 26, true) + dv.getUint16(lp + 28, true);
    const raw = u8.subarray(start, start + e.size);
    if (e.method === 0) return raw;
    if (e.method !== 8) return null;
    if (hasNative()) {
      try {
        const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      } catch {
        /* trailing bytes or a quirk the browser refuses: inflate it here */
      }
    }
    const { inflateRaw } = await import('./inflate');
    return inflateRaw(raw, e.full);
  };
  return {
    names: [...entries.keys()],
    has: (n) => !!find(n),
    bytes,
    text: async (n) => {
      const b = await bytes(n);
      return b ? decodeText(b) : null;
    },
  };
}

/**
 * 2.7.5.2: a book's text in the encoding it says it's in. Older EPUBs (and some converters) write
 * ISO-8859-1, Windows-1252 or UTF-16 and declare it in the XML prolog or a <meta charset>; read as
 * UTF-8 their quotes and accents came out as "�". UTF-8 that isn't valid falls back to Windows-1252.
 */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  const head = new TextDecoder('latin1').decode(b.subarray(0, 1024));
  const label = (/<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)/i.exec(head) ??
    /<meta[^>]*charset\s*=\s*["']?([\w.:-]+)/i.exec(head))?.[1];
  if (label && !/^utf-?8$/i.test(label)) {
    try {
      return new TextDecoder(label).decode(b);
    } catch {
      /* a label the browser doesn't know: try UTF-8 */
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

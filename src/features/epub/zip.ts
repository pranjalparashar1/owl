/**
 * 2.5: just enough ZIP to read an EPUB: the central directory, stored and deflated entries.
 * Inflating is the browser's own DecompressionStream ('deflate-raw', iOS 16.4+), so there's no
 * library to ship. Entries are read on demand; nothing is unpacked up front.
 */
export interface Zip {
  names: string[];
  has(name: string): boolean;
  bytes(name: string): Promise<Uint8Array | null>;
  text(name: string): Promise<string | null>;
}

interface Entry {
  method: number;
  size: number;
  local: number;
}

const utf8 = new TextDecoder();

export function openZip(buf: ArrayBuffer): Zip {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  // end of central directory: the last 0x06054b50 within the final 64 KB + 22 bytes
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries = new Map<string, Entry>();
  for (let k = 0; k < count && p + 46 <= u8.length; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extra = dv.getUint16(p + 30, true);
    const comment = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = utf8.decode(u8.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { method, size, local });
    p += 46 + nameLen + extra + comment;
  }
  // some tools write names percent-encoded or with a different case: look those up too
  const lower = new Map([...entries.keys()].map((n) => [n.toLowerCase(), n]));
  const find = (name: string) => {
    const n = name.replace(/^\/+/, '');
    return entries.get(n) ?? entries.get(lower.get(n.toLowerCase()) ?? '') ?? null;
  };
  const bytes = async (name: string): Promise<Uint8Array | null> => {
    const e = find(name);
    if (!e) return null;
    const lp = e.local;
    if (dv.getUint32(lp, true) !== 0x04034b50) return null;
    const start = lp + 30 + dv.getUint16(lp + 26, true) + dv.getUint16(lp + 28, true);
    const raw = u8.subarray(start, start + e.size);
    if (e.method === 0) return raw;
    if (e.method !== 8) return null;
    const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };
  return {
    names: [...entries.keys()],
    has: (n) => !!find(n),
    bytes,
    text: async (n) => {
      const b = await bytes(n);
      return b ? utf8.decode(b) : null;
    },
  };
}

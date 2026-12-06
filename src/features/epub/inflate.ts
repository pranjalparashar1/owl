/**
 * 2.7.5.2: raw DEFLATE (RFC 1951) in plain script, for browsers without
 * DecompressionStream('deflate-raw') (iOS before 16.4, older Android WebViews). Small and slow next to
 * the browser's own, so it only runs when that one is missing or refuses an entry.
 */

const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289,
  16385, 24577,
];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A canonical Huffman code: counts per length and symbols in code order. */
interface Tree {
  counts: Uint16Array;
  symbols: Uint16Array;
}
function tree(lengths: ArrayLike<number>, n: number): Tree {
  const counts = new Uint16Array(16);
  for (let i = 0; i < n; i++) counts[lengths[i]]++;
  counts[0] = 0;
  const offs = new Uint16Array(16);
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(n);
  for (let i = 0; i < n; i++) if (lengths[i]) symbols[offs[lengths[i]]++] = i;
  return { counts, symbols };
}

let fixed: { lit: Tree; dist: Tree } | null = null;
function fixedTrees() {
  if (fixed) return fixed;
  const l = new Uint8Array(288);
  l.fill(8, 0, 144);
  l.fill(9, 144, 256);
  l.fill(7, 256, 280);
  l.fill(8, 280, 288);
  fixed = { lit: tree(l, 288), dist: tree(new Uint8Array(30).fill(5), 30) };
  return fixed;
}

export function inflateRaw(src: Uint8Array, sizeHint = 0): Uint8Array {
  let out = new Uint8Array(Math.max(1024, sizeHint));
  let o = 0;
  let pos = 0;
  let bit = 0;
  let nbits = 0;
  const need = (n: number) => {
    if (o + n <= out.length) return;
    let len = out.length * 2;
    while (len < o + n) len *= 2;
    const next = new Uint8Array(len);
    next.set(out);
    out = next;
  };
  const bits = (n: number) => {
    while (nbits < n) {
      if (pos >= src.length) throw new Error('inflate: unexpected end');
      bit |= src[pos++] << nbits;
      nbits += 8;
    }
    const v = bit & ((1 << n) - 1);
    bit >>>= n;
    nbits -= n;
    return v;
  };
  const decode = (t: Tree) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = t.counts[len];
      if (code - first < count) return t.symbols[index + code - first];
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error('inflate: bad code');
  };

  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bit = 0;
      nbits = 0;
      if (pos + 4 > src.length) throw new Error('inflate: unexpected end');
      const len = src[pos] | (src[pos + 1] << 8);
      pos += 4;
      if (pos + len > src.length) throw new Error('inflate: unexpected end');
      need(len);
      out.set(src.subarray(pos, pos + len), o);
      o += len;
      pos += len;
      continue;
    }
    let lit: Tree;
    let dist: Tree;
    if (type === 1) ({ lit, dist } = fixedTrees());
    else if (type === 2) {
      const hlit = bits(5) + 257;
      const hdist = bits(5) + 1;
      const hclen = bits(4) + 4;
      const cl = new Uint8Array(19);
      for (let i = 0; i < hclen; i++) cl[CL_ORDER[i]] = bits(3);
      const clt = tree(cl, 19);
      const lens = new Uint8Array(hlit + hdist);
      for (let i = 0; i < hlit + hdist;) {
        const sym = decode(clt);
        if (sym < 16) lens[i++] = sym;
        else {
          let rep = 0;
          let val = 0;
          if (sym === 16) {
            if (!i) throw new Error('inflate: bad lengths');
            val = lens[i - 1];
            rep = 3 + bits(2);
          } else if (sym === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          while (rep-- && i < lens.length) lens[i++] = val;
        }
      }
      lit = tree(lens, hlit);
      dist = tree(lens.subarray(hlit), hdist);
    } else throw new Error('inflate: bad block');
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) {
        need(1);
        out[o++] = sym;
      } else if (sym === 256) break;
      else {
        const li = sym - 257;
        if (li >= 29) throw new Error('inflate: bad length');
        const len = LEN_BASE[li] + bits(LEN_EXTRA[li]);
        const di = decode(dist);
        if (di >= 30) throw new Error('inflate: bad distance');
        const d = DIST_BASE[di] + bits(DIST_EXTRA[di]);
        if (d > o) throw new Error('inflate: distance too far');
        need(len);
        for (let k = 0; k < len; k++, o++) out[o] = out[o - d];
      }
    }
  }
  return out.subarray(0, o);
}

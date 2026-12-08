/**
 * pdf.js operator codes (`OPS` in pdfjs-dist, stable across 2.x–5.x) and helpers for reading an operator list. Inlined so the
 * modules that read one don't pull the pdf.js runtime into their chunk.
 */
export const OPS = {
  SAVE: 10,
  RESTORE: 11,
  TRANSFORM: 12,
  CLIP: 29,
  EO_CLIP: 30,
  BEGIN_TEXT: 31,
  CHAR_SPACING: 33, // Tc
  WORD_SPACING: 34, // Tw
  H_SCALE: 35,
  SET_LEADING: 36, // TL
  SET_FONT: 37,
  SET_MATRIX: 42, // Tm: [a, b, c, d, e, f]
  FILL_RGB: 59,
  SHADING: 62,
  FORM_BEGIN: 74,
  FORM_END: 75,
  GROUP_BEGIN: 76,
  GROUP_END: 77,
  ANNOT_BEGIN: 80,
  ANNOT_END: 81,
  IMAGE: 85,
  INLINE_IMAGE: 86,
  INLINE_IMAGE_GROUP: 87,
  IMAGE_REPEAT: 88,
  PATH: 91,
} as const;
export const SHOW_TEXT = new Set([44, 45, 46, 47]);
export const MOVE_TEXT = new Set([40, 41]); // Td, TD: [tx, ty]
export const NEXT_LINE = new Set([43, 46, 47]); // T* and the two quote operators

export interface OpList {
  fnArray: ArrayLike<number>;
  argsArray: unknown[];
}

/** Affine matrix [a, b, c, d, e, f], the same layout as canvas `setTransform` and pdf.js. */
export type Matrix = [number, number, number, number, number, number];
export const mul = (m: Matrix, n: ArrayLike<number>): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/** An operator's numbers: pdf.js 5 packs Tm's six numbers into one typed array. */
export function numArgs(raw: unknown): (k: number, or?: number) => number {
  const r = raw as ArrayLike<unknown> | null;
  const a = (r && r.length === 1 && typeof r[0] === 'object' ? r[0] : r) as ArrayLike<number> | null;
  return (k, or = 0) => Number(a?.[k]) || or;
}

/**
 * Walks two key strings in step, calling `match(i, j)` for each pair that lines up. A mismatch resyncs on the next run of 3
 * (up to 40 ahead in `keys`, 8 in `tk`); with none it stops. Returns where `keys` stopped.
 */
export function resync(keys: string, tk: string[], match: (i: number, j: number) => void): number {
  const same = (a: number, b: number) => keys.slice(a, a + 3) === tk.slice(b, b + 3).join('');
  let i = 0;
  let j = 0;
  while (i < keys.length && j < tk.length) {
    if (keys[i] === tk[j]) {
      match(i++, j++);
      continue;
    }
    let found = false;
    for (let d = 1; d <= 40 && !found; d++) {
      if (i + d < keys.length && same(i + d, j)) {
        i += d;
        found = true;
      } else if (d <= 8 && j + d < tk.length && same(i, j + d)) {
        j += d;
        found = true;
      }
    }
    if (!found) break;
  }
  return i;
}

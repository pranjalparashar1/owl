import type { PDFPageProxy } from './pdfjs';
import { photoFromPixels, type ImageSource } from './tint';

/** Affine matrix [a, b, c, d, e, f], the same layout as canvas `setTransform` and pdf.js. */
export type Matrix = [number, number, number, number, number, number];

// pdf.js OPS codes (stable across 2.x–5.x; see `OPS` in pdfjs-dist). Inlined so this module
// doesn't pull the pdf.js runtime into the main chunk.
const SAVE = 10;
const RESTORE = 11;
const TRANSFORM = 12;
const FORM_BEGIN = 74;
const FORM_END = 75;
const GROUP_BEGIN = 76;
const GROUP_END = 77;
const ANNOT_BEGIN = 80;
const ANNOT_END = 81;
const IMAGE = 85;
const INLINE_IMAGE = 86;
const INLINE_IMAGE_GROUP = 87;
const IMAGE_REPEAT = 88;

const mul = (m: Matrix, n: ArrayLike<number>): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/**
 * A raster image the page paints: where (`m`, unit square to user space, or to canvas pixels
 * after `toCanvasSpace`) and, when its own pixels could be read, whether it's a photo. `photo`
 * is decided once per image from the image itself, so the page canvas, its detail tiles, the
 * previews and the thumbs all agree (2.0.1); when it's unknown `tintCanvas` samples the render.
 */
export interface PageImage {
  m: Matrix;
  photo?: boolean;
  /** Covers most of the page (a scanned page, a full-page plate): themed like the page unless
   * it's a photo (2.2.9.1). */
  page?: boolean;
  /** pdf.js object id (XObject images) or the inline image data. Dropped by `toCanvasSpace`. */
  src?: string | object;
}

interface OpList {
  fnArray: ArrayLike<number>;
  argsArray: unknown[];
}

/**
 * Where a page paints raster images, as matrices that map the unit square to PDF user space
 * (pdf.js draws every image into the unit square of the current transform). Image *masks*
 * are left out on purpose: they're painted in the fill colour, like text, so they should
 * invert with it. Images inside annotation appearances are left out too.
 */
export function imageMatrices(ops: OpList): PageImage[] {
  const out: PageImage[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  let annot = 0;
  const { fnArray, argsArray } = ops;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[] | null;
    switch (fn) {
      case SAVE:
      case GROUP_BEGIN:
        stack.push(ctm);
        break;
      case RESTORE:
      case GROUP_END:
      case FORM_END:
        ctm = stack.pop() ?? ctm;
        break;
      case TRANSFORM:
        if (args) ctm = mul(ctm, args as number[]);
        break;
      case FORM_BEGIN: {
        stack.push(ctm);
        const m = args?.[0] as number[] | null | undefined;
        if (m && m.length === 6) ctm = mul(ctm, m);
        break;
      }
      case ANNOT_BEGIN:
        stack.push(ctm);
        annot++;
        break;
      case ANNOT_END:
        ctm = stack.pop() ?? ctm;
        annot = Math.max(0, annot - 1);
        break;
      case IMAGE:
      case INLINE_IMAGE:
        if (!annot) out.push({ m: ctm, src: srcOf(args?.[0]) });
        break;
      case IMAGE_REPEAT: {
        if (annot || !args) break;
        const [id, sx, sy, positions] = args as [unknown, number, number, ArrayLike<number>];
        for (let k = 0; k + 1 < positions.length; k += 2)
          out.push({ m: mul(ctm, [sx, 0, 0, sy, positions[k], positions[k + 1]]), src: srcOf(id) });
        break;
      }
      case INLINE_IMAGE_GROUP: {
        if (annot || !args) break;
        const map = args[1] as Array<{ transform: number[] }>;
        // pdf.js applies entry.transform then scale(1, -1) and draws into (0, -1, 1, 1): the unit square
        for (const e of map) out.push({ m: mul(ctm, e.transform), src: srcOf(args[0]) });
        break;
      }
    }
  }
  return out;
}

const srcOf = (a: unknown) => (typeof a === 'string' || (a && typeof a === 'object') ? (a as string | object) : undefined);

interface PdfObjs {
  get(id: string): unknown;
}

/** The decoded image pdf.js painted: an ImageBitmap, or RGB(A) bytes. Null if it's gone. */
function decoded(page: PDFPageProxy, src: string | object): ImageSource | null {
  let img: unknown = src;
  if (typeof src === 'string') {
    const p = page as unknown as { objs: PdfObjs; commonObjs: PdfObjs };
    try {
      img = (src.startsWith('g_') ? p.commonObjs : p.objs).get(src);
    } catch {
      return null; // not resolved, or already cleaned up
    }
  }
  return img && typeof img === 'object' ? (img as ImageSource) : null;
}

/** Photo or figure for each image, from the image's own pixels (same answer at any zoom or crop). */
function judge(page: PDFPageProxy, list: PageImage[]): PageImage[] {
  const seen = new Map<string | object, boolean | undefined>();
  const [vx0, vy0, vx1, vy1] = page.view;
  const area = Math.abs((vx1 - vx0) * (vy1 - vy0)) || 1;
  return list.map(({ m, src }) => {
    const big = boxArea(m, page.view) / area >= PAGE_COVER;
    if (!src) return { m, page: big };
    if (!seen.has(src)) {
      const img = decoded(page, src);
      seen.set(src, img ? photoFromPixels(img) : undefined);
    }
    return { m, page: big, photo: seen.get(src) };
  });
}

/** Share of the page an image must cover to count as the page itself (a scan), not a picture on it. */
const PAGE_COVER = 0.7;

/** Area of a unit-square placement's bounding box, clipped to the page's `view` box. */
function boxArea(m: Matrix, view: number[]): number {
  const xs = [m[4], m[0] + m[4], m[2] + m[4], m[0] + m[2] + m[4]];
  const ys = [m[5], m[1] + m[5], m[3] + m[5], m[1] + m[3] + m[5]];
  const w = Math.min(Math.max(...xs), Math.max(view[0], view[2])) - Math.max(Math.min(...xs), Math.min(view[0], view[2]));
  const h = Math.min(Math.max(...ys), Math.max(view[1], view[3])) - Math.max(Math.min(...ys), Math.min(view[1], view[3]));
  return Math.max(0, w) * Math.max(0, h);
}

const cache = new WeakMap<PDFPageProxy, PageImage[]>();

/**
 * Image placements for a page that has just been rendered. Reads the operator list the render
 * already fetched (no second trip to the worker); falls back to asking pdf.js for it.
 */
export async function pageImageMatrices(page: PDFPageProxy, renderTask?: unknown): Promise<PageImage[]> {
  const hit = cache.get(page);
  if (hit) return hit;
  let ops = (renderTask as { _internalRenderTask?: { operatorList?: OpList } } | undefined)?._internalRenderTask?.operatorList;
  if (!ops?.fnArray) {
    try {
      ops = await page.getOperatorList();
    } catch {
      return [];
    }
  }
  const list = judge(page, imageMatrices(ops));
  cache.set(page, list);
  return list;
}

/**
 * Image placements in a rendered canvas's pixels. `viewportTransform` is the pdf.js viewport's
 * `transform`; `ratio` is any extra device-pixel scale passed to `render({ transform })`.
 */
export function toCanvasSpace(list: PageImage[], viewportTransform: number[], ratio = 1, dx = 0, dy = 0): PageImage[] {
  const base = mul([ratio, 0, 0, ratio, dx, dy], viewportTransform);
  return list.map(({ m, photo, page }) => ({ m: mul(base, m), photo, page }));
}

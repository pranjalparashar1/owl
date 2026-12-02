import type { ReaderTheme } from '../types';
import type { Matrix, PageImage } from './pageImages';

/**
 * Dark, black and sepia are baked into each page bitmap with canvas compositing (see
 * `tintCanvas`), so the compositor only ever scrolls plain opaque bitmaps. A CSS `filter`
 * forced iOS to re-filter every page on every frame; pdf.js's `pageColors` needs `ctx.filter`,
 * which iOS Safari lacks. Box colour shown before a page has rendered, matching the tinted page:
 */
export const PAGE_BG: Record<ReaderTheme, string> = {
  light: '#ffffff',
  sepia: '#f6eedd',
  dark: '#1f1f1f',
  black: '#000000',
};

/** How far Black lifts anti-aliased glyph edges toward white (0 = plain inversion). */
const BLACK_EDGE_LIFT = 0.6;

/** A page bitmap: a canvas on the main thread, an OffscreenCanvas in a render worker (2.0). */
export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function newCanvas(w: number, h: number): AnyCanvas {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}
const ctx2d = (c: AnyCanvas, opts?: CanvasRenderingContext2DSettings) => c.getContext('2d', opts) as Ctx2D | null;

/** True for the themes that flip the page's lightness. */
export const isInverted = (theme: ReaderTheme) => theme === 'dark' || theme === 'black';

/**
 * Bakes the reading theme into a rendered page.
 *
 * Dark ≈ CSS `invert(0.88) hue-rotate(180deg)`: invert, pull the contrast in, then put the
 * original hues back with the `hue` blend mode. That's right for text, rules and line art.
 * Black is the same with a pure #000 page for OLED. Page ink stays neutral white: warm white is
 * for the chrome only (2.0.3.1). Sepia multiplies by the paper colour.
 *
 * 2.2.9.1: the theme is for the page and its text only. Every raster image the page paints
 * (`images`, in canvas pixels; see `pageImages.ts`) is copied back from the untinted render in
 * its true colours, in every theme: photos, charts and diagrams alike (before, figures inverted
 * with the page, sepia tinted everything, and photos were dimmed). One exception: an image that
 * covers most of the page (`page`) and isn't a photo is a scan, i.e. the page itself, so it
 * takes the theme. Image masks aren't in `images`: they're ink, like text. Every step is a GPU
 * canvas op, no `ctx.filter`.
 */
export function tintCanvas<C extends AnyCanvas>(canvas: C, theme: ReaderTheme, images: PageImage[] = []): C {
  if (theme === 'light') return canvas;
  const { width: w, height: h } = canvas;
  // decide what to keep before the page is touched (a scan's fallback sample reads the original)
  const keep = images.filter((i) => !i.page || (i.photo ?? isPhoto(canvas, i.m))).map((i) => i.m);
  if (theme === 'sepia' && !keep.length) {
    const ctx = ctx2d(canvas)!;
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = PAGE_BG.sepia;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    return canvas;
  }

  const out = newCanvas(w, h) as C;
  const ctx = ctx2d(out)!;
  ctx.drawImage(canvas, 0, 0);
  if (theme === 'sepia') {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = PAGE_BG.sepia;
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.globalCompositeOperation = 'difference';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h); // invert
    ctx.globalCompositeOperation = 'source-over';
    if (theme === 'dark') {
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h); // white→#1f1f1f, black→#e0e0e0 (the 0.88 in invert(0.88))
    } else {
      // 2.0.3.2: pure white ink, and anti-aliased edges lifted (screen the page over itself, 60%:
      // x → x + 0.6·x·(1 − x)), so glyphs read as full-weight white on black, like ReadEra. 2.0.2
      // capped ink at #e0e0e0, and light-on-black edges blended in sRGB look thinner than the same
      // glyph dark-on-white, so text looked grey and spindly. Black stays #000.
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = BLACK_EDGE_LIFT;
      ctx.drawImage(out, 0, 0);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'hue';
    ctx.drawImage(canvas, 0, 0); // original hue, inverted lightness
  }
  ctx.globalCompositeOperation = 'source-over';

  // images: the original pixels, untouched
  for (const m of keep) {
    ctx.save();
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.beginPath();
    ctx.rect(0, 0, 1, 1);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clip();
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
  }
  canvas.width = 0; // free the untinted bitmap
  return out;
}

const SAMPLE = 32;
let sampler: Ctx2D | null = null;

/** A 32×32 nearest-pixel sample of (part of) a drawable, as RGBA bytes. Nearest, not smoothed:
 * averaging blurs a scan's crisp ink into grey, which is what tells photos apart. */
function sample(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number): Uint8ClampedArray | null {
  if (!sampler) {
    sampler = ctx2d(newCanvas(SAMPLE, SAMPLE), { willReadFrequently: true });
    if (!sampler) return null;
  }
  sampler.imageSmoothingEnabled = false;
  sampler.clearRect(0, 0, SAMPLE, SAMPLE);
  sampler.drawImage(src, sx, sy, sw, sh, 0, 0, SAMPLE, SAMPLE);
  return sampler.getImageData(0, 0, SAMPLE, SAMPLE).data;
}

/** Axis-aligned pixel box of a unit-square placement, clamped to the canvas. */
function boxOf(m: Matrix, w: number, h: number) {
  const xs = [m[4], m[0] + m[4], m[2] + m[4], m[0] + m[2] + m[4]];
  const ys = [m[5], m[1] + m[5], m[3] + m[5], m[1] + m[3] + m[5]];
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const x1 = Math.min(w, Math.ceil(Math.max(...xs)));
  const y1 = Math.min(h, Math.ceil(Math.max(...ys)));
  return { x0, y0, x1, y1 };
}

/**
 * Fallback when the image's own pixels couldn't be read: sample where it landed on the render.
 * Images under ~6 px are dropped (nothing to see, not worth a sample). A detail tile may hold
 * only part of an image, so this can disagree with the page canvas; `photoFromPixels` can't.
 */
export function isPhoto(src: AnyCanvas, m: Matrix): boolean {
  const { x0, y0, x1, y1 } = boxOf(m, src.width, src.height);
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 6 || bh < 6) return false;
  const px = sample(src, x0, y0, bw, bh);
  return !px || classify(px) === 'photo';
}

/** A decoded pdf.js image: an ImageBitmap (`bitmap`) or bytes (`data`, `kind` 2 = RGB, 3 = RGBA). */
export interface ImageSource {
  width?: number;
  height?: number;
  bitmap?: ImageBitmap;
  data?: ArrayLike<number>;
  kind?: number;
}

/**
 * Photo or figure from the image's own pixels, the whole image at its own resolution, so every
 * render of the page (canvas, tile, preview, thumb) agrees. Undefined when they can't be read
 * (1-bit images, an unknown format, a closed bitmap): the caller samples the render instead.
 */
export function photoFromPixels(img: ImageSource): boolean | undefined {
  const { width: w = 0, height: h = 0 } = img;
  if (w < 1 || h < 1) return undefined;
  try {
    if (img.bitmap) {
      const px = sample(img.bitmap, 0, 0, w, h);
      return px ? classify(px) === 'photo' : undefined;
    }
    const { data, kind } = img;
    const ch = kind === 2 ? 3 : kind === 3 ? 4 : 0;
    if (!data || !ch || data.length < w * h * ch) return undefined;
    const px = new Uint8ClampedArray(SAMPLE * SAMPLE * 4);
    for (let j = 0; j < SAMPLE; j++) {
      const y = Math.min(h - 1, Math.floor(((j + 0.5) * h) / SAMPLE));
      for (let i = 0; i < SAMPLE; i++) {
        const x = Math.min(w - 1, Math.floor(((i + 0.5) * w) / SAMPLE));
        const s = (y * w + x) * ch;
        const d = (j * SAMPLE + i) * 4;
        px[d] = data[s];
        px[d + 1] = data[s + 1];
        px[d + 2] = data[s + 2];
        px[d + 3] = 255;
      }
    }
    return classify(px) === 'photo';
  } catch {
    return undefined;
  }
}

/** Half-width, in 0–255 levels, of the band one paper tone may spread over. */
const FLAT_BAND = 10;

/**
 * Exposed for tests. `px` is RGBA bytes. A scan, chart or diagram is flat paper plus ink or flat
 * colour; a photo is continuous tone.
 *
 * 1.7.2 counted light pixels ("paper") alone, with the line at 50%. 2.0.1 added "and few grey
 * mid-tones (under 20%)". Both still called a high-key photo a figure: the Starship photos in
 * Isaacson's Elon Musk are ~78% pale overcast sky with only ~13% mid-greys, so they went negative
 * in Black (2.0.1, Learnings R13). What tells them apart is how *flat* the light part is. Paper
 * is one tone (the brightest ±10 levels hold nearly all of it, even through scanner grain and
 * JPEG noise: 75–81%), while a sky is a gradient with clouds spread over 0.7–0.95 (~45%).
 */
export function classify(px: Uint8ClampedArray | number[]): 'photo' | 'figure' {
  const light = new Uint32Array(256); // low-chroma light pixels by luminance level
  let greyMid = 0;
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue; // transparent: not part of the picture
    const r = px[i] / 255;
    const g = px[i + 1] / 255;
    const b = px[i + 2] / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (chroma < 0.18) {
      if (lum > 0.7)
        light[Math.round(lum * 255)]++; // white or yellowed paper, or a pale sky
      else if (lum >= 0.3) greyMid++;
    }
    n++;
  }
  if (!n) return 'figure';
  // the most pixels any one paper tone (±10 levels) holds
  let win = 0;
  for (let v = 0; v <= 2 * FLAT_BAND && v < 256; v++) win += light[v];
  let flat = win;
  for (let c = FLAT_BAND + 1; c + FLAT_BAND < 256; c++) {
    win += light[c + FLAT_BAND] - light[c - FLAT_BAND - 1];
    if (win > flat) flat = win;
  }
  const p = flat / n;
  return p >= 0.85 || (p >= 0.6 && greyMid / n < 0.2) ? 'figure' : 'photo';
}

/**
 * 2.1 Spread mode, pages without a text layer (scans, pictures). OCR is out of scope, so the page
 * image itself is made readable: its margins (and a scanner's spine shadow) are trimmed so the
 * text fills the column's width, a running header or page number set apart at the top or foot is
 * left out, and the blank rows between lines are where the image may be cut into screen-tall
 * strips. Found once per page from a small light-theme render; positions are page fractions.
 */
export interface ScanInfo {
  /** the content's box */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** where a cut won't go through a line: the middle of each blank run, top to bottom */
  cuts: number[];
}

/** `px` is RGBA, `w` × `h`. Ink is anything noticeably darker than the paper. */
export function scanInfo(px: Uint8ClampedArray, w: number, h: number): ScanInfo {
  const lum = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < lum.length; i++, j += 4) {
    const v = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
    lum[i] = v;
    hist[v]++;
  }
  // paper: the most common light tone
  let paper = 255;
  let most = 0;
  for (let v = 128; v < 256; v++) if (hist[v] > most) [most, paper] = [hist[v], v];
  const ink = (i: number) => lum[i] < paper - 48;

  const colInk = new Uint32Array(w);
  const rowInk = new Uint32Array(h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (ink(y * w + x)) {
        colInk[x]++;
        rowInk[y]++;
      }
  // a column inked nearly top to bottom is a spine shadow or a scanner edge, not text
  const shadow = (x: number) => colInk[x] > h * 0.6;
  for (let x = 0; x < w; x++)
    if (shadow(x)) {
      for (let y = 0; y < h; y++) if (ink(y * w + x)) rowInk[y]--;
      colInk[x] = 0;
    }
  const minCol = Math.max(1, h * 0.004);
  const minRow = Math.max(1, w * 0.004);
  let x0 = 0;
  let x1 = w - 1;
  while (x0 < w && colInk[x0] < minCol) x0++;
  while (x1 > x0 && colInk[x1] < minCol) x1--;

  // bands of ink rows (text lines), and the blank runs between them
  const bands: Array<[number, number]> = [];
  let start = -1;
  for (let y = 0; y <= h; y++) {
    const on = y < h && rowInk[y] >= minRow;
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      bands.push([start, y]);
      start = -1;
    }
  }
  if (!bands.length || x1 <= x0) return { x0: 0, y0: 0, x1: 1, y1: 1, cuts: [] };
  // a line broken by a pale row (accents, descenders, a faint scan) is still one line
  const join = Math.max(1, Math.round(h * 0.004));
  for (let k = bands.length - 1; k > 0; k--)
    if (bands[k][0] - bands[k - 1][1] <= join) {
      bands[k - 1] = [bands[k - 1][0], bands[k][1]];
      bands.splice(k, 1);
    }
  // a header or page number apart from the body, at the top or foot
  const gaps = bands.slice(1).map((b, i) => b[0] - bands[i][1]);
  // the gap between lines: the lower quartile (paragraph and section gaps are the big ones)
  const typical = gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 4)] ?? 0;
  const small = (b: [number, number]) => b[1] - b[0] < h * 0.03;
  // how wide a band's ink runs: a page number or running head is a short line
  const narrow = (b: [number, number]) => {
    let lo = w;
    let hi = 0;
    for (let y = b[0]; y < b[1]; y++)
      for (let x = x0; x <= x1; x++)
        if (!shadow(x) && ink(y * w + x)) {
          if (x < lo) lo = x;
          if (x > hi) hi = x;
        }
    return hi - lo < (x1 - x0) * 0.6;
  };
  const apart = (g: number) => g > Math.max(typical * 1.6, h * 0.012);
  const edge = (b: [number, number], g: number) => small(b) && apart(g) && (narrow(b) || g > typical * 2.5);
  if (bands.length > 2 && bands[0][1] < h * 0.14 && edge(bands[0], gaps[0])) {
    bands.shift();
    gaps.shift();
  }
  const n = bands.length;
  if (n > 3 && bands[n - 1][0] > h * 0.84 && edge(bands[n - 1], gaps[n - 2])) bands.pop();

  const pad = Math.round(Math.min(w, h) * 0.012);
  const top = Math.max(0, bands[0][0] - pad);
  const bottom = Math.min(h, bands[bands.length - 1][1] + pad);
  const cuts: number[] = [];
  for (let k = 1; k < bands.length; k++) cuts.push((bands[k - 1][1] + bands[k][0]) / 2 / h);
  return {
    x0: Math.max(0, x0 - pad) / w,
    x1: Math.min(w, x1 + 1 + pad) / w,
    y0: top / h,
    y1: bottom / h,
    cuts,
  };
}

/**
 * Cuts a scan's content into strips no taller than `maxH` (CSS px), at blank rows where it can.
 * `scale` is CSS px per page fraction of height. Returns [y0, y1] page fractions per strip.
 */
export function stripsOf(info: ScanInfo, scale: number, maxH: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let at = info.y0;
  // tallest strip, in page fractions. 2.1.2.3: never under 1/50 of the page. A column narrower
  // than its margins (a window a few px wide) gave a zero or negative limit, and this loop never
  // ended: the whole app froze.
  const raw = maxH / scale;
  const limit = raw > 0.02 ? raw : 0.02; // NaN too
  while (info.y1 - at > limit) {
    const cut = info.cuts.filter((c) => c > at + limit * 0.5 && c <= at + limit).pop();
    const next = cut ?? at + limit;
    out.push([at, next]);
    at = next;
  }
  if (info.y1 - at > 0.002) out.push([at, info.y1]);
  return out;
}

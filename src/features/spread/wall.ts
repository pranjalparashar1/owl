/**
 * 2.7.2: the gallery wall's grid, as index.css lays it out (`.gallery-hang`: columns at least 92 px
 * wide and 18 px apart, rows 20 px apart; a piece is its frame, then 7 px and a 14 px plaque). Spread
 * reads it before the wall exists to know which pages it opens on, so their pictures are drawn while
 * the fingers are still closing.
 */
const MIN_COL = 92;
const COL_GAP = 18;
export const ROW_GAP = 20;
const UNDER = 7 + 14;
/** the wall's side padding (index.css `.gallery-wall`, without a safe area) */
const SIDE = 20;

/** Columns, their width and a piece's height on a wall `w` px wide (inside its padding). */
export function wallGrid(w: number, aspect: number) {
  const cols = Math.max(1, Math.floor((w + COL_GAP) / (MIN_COL + COL_GAP)));
  const colW = (w - (cols - 1) * COL_GAP) / cols;
  return { cols, colW, pieceH: colW / aspect + UNDER };
}

/**
 * The pages on screen when the wall opens (the page you were on in the middle of it), and a row
 * either side: nearest first, as the worker should draw them.
 */
export function openingPages(current: number, numPages: number, aspect: number, vw: number, vh: number) {
  const { cols, pieceH } = wallGrid(vw - 2 * SIDE, aspect);
  const rows = Math.ceil(vh / (pieceH + ROW_GAP)) + 1;
  const half = Math.ceil((cols * rows) / 2);
  const out = [current];
  for (let d = 1; d <= half; d++) for (const n of [current - d, current + d]) if (n >= 1 && n <= numPages) out.push(n);
  return out;
}

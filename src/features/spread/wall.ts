/**
 * 2.7.2: the gallery wall's grid, as index.css lays it out (`.gallery-hang`: columns at least 96 px
 * wide and 12 px apart, rows 14 px apart; a piece is its frame, then 5 px and a 13 px plaque; 2.7.6). Spread
 * reads it before the wall exists to know which pages it opens on, so their pictures are drawn while
 * the fingers are still closing.
 */
const MIN_COL = 96;
const COL_GAP = 12;
const ROW_GAP = 14;
const UNDER = 5 + 13;
/** the wall's side padding (index.css `.gallery-wall`, without a safe area) */
const SIDE = 14;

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

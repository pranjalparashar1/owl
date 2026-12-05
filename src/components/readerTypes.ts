import type { BookPoint, BookRecord, ClipRange, ReaderLocation, ReaderTheme, ReadingProgress } from '../types';
import type { PDFDocumentProxy } from '../lib/pdfjs';
import type { Block as PassageBlock } from '../features/clip/text';
import type { Typeface } from '../lib/settings';

export interface ReaderHandle {
  /** 1-indexed. `frac` (Scroll mode) lands that far down the page instead of at its top. */
  goToPage(page: number, frac?: number): void;
  zoom(dir: 1 | -1 | 0): void; // 0 = fit the text column to the screen
  /** The page's 720 px preview (blob URL) for the scrubber; null if superseded or failed. */
  previewUrl(page: number): Promise<string | null>;
  /** A page's text (the lookup's context chips, Perch). `idle` (2.6, Perch's whole-book index):
   * read only when the reader is still, and never lay out a page to get it. `plain` (2.6.1, Perch's
   * chapter): now, but text only (Spread doesn't lay the page out). */
  getPageText(page: number, opts?: { idle?: boolean; plain?: boolean }): Promise<string>;
  /** The open pdf.js document, for on-demand tools (Clip & Export). */
  getDocument(): PDFDocumentProxy | null;
  /** The PDF's chapters (its outline), flattened; [] when it has none. */
  getOutline(): Promise<OutlineItem[]>;
  /** Draws the visible pages in `theme` ahead of a theme change, so it can swap in at once. */
  prepareTheme(theme: ReaderTheme): Promise<void>;
  /** 2.1: where the reader is (the page at the top of the screen and how far down it), so a
   * switch between Classic and Spread lands on the same spot. */
  getPosition(): BookPoint | null;
  /** 2.4.5.2, Spread only: what Clip Mode needs from the typeset book. */
  spreadClip?: SpreadClipBridge;
  /** 2.5, EPUB only: a clipped passage's text (an EPUB has no PDF for Export to read). */
  passage?(range: ClipRange): Promise<PassageBlock[]>;
  /** 2.5.1, EPUB only: the book's page cut (`EpubBook.flow`) and the chapter a page is in */
  flow?: { id: string; chapterStart(page: number): number };
}

/** 2.4.5: a place in Spread's typeset book (PDF page, block on it, character in that block). */
export interface SpreadPos {
  page: number;
  b: number;
  c: number;
}
export interface SpreadClipBridge {
  /** 2.4.5.3: the top and foot (page fractions) of the PDF line holding character `c` of text block `b`. */
  lineY(page: number, b: number, c: number): { y0: number; y1: number } | null;
}

export interface OutlineItem {
  title: string;
  /** 1-indexed */
  page: number;
  /** 0 = chapter, 1 = section */
  depth: number;
}

export interface ReaderProps {
  book: BookRecord;
  data: ArrayBuffer;
  fileName: string;
  theme: ReaderTheme;
  /** Single funnel for position updates (saved to IndexedDB by the shell). */
  onProgressChange: (p: ReadingProgress) => void;
  onLocation: (loc: ReaderLocation) => void;
  /** A tap on the page that isn't ending a selection: toggles the reader bars. */
  onTap: () => void;
  onPageTurn: () => void;
  onError: (message: string) => void;
  /** 2.1: open here instead of at the saved page (a switch between reading modes). */
  startAt?: BookPoint | null;
  /** Spread mode's text size, CSS px. */
  textSize?: number;
  /** 2.5.5, Spread: the book's typeface (Settings). */
  typeface?: Typeface;
  /** 2.2, Classic: the scrubber is off, so scroll with the device's own scrolling (scroll
   * indicator shown, iOS momentum never capped). */
  nativeScroll?: boolean;
  /** 2.2.1, Spread: a riffle landed somewhere else, so the back chip can return to `from`. */
  onRiffled?: (fromLabel: number, from: BookPoint, toLabel: number) => void;
  /** 2.4.5.2, Spread: Clip Mode is open, so a tap picks a paragraph instead of turning (swipes still turn). */
  clipping?: boolean;
}

import type { BookRecord, ReaderLocation, ReaderTheme, ReadingProgress } from '../types';
import type { PDFDocumentProxy } from '../lib/pdfjs';

export interface ReaderHandle {
  /** 1-indexed. `frac` (Scroll mode) lands that far down the page instead of at its top. */
  goToPage(page: number, frac?: number): void;
  zoom(dir: 1 | -1 | 0): void; // 0 = fit the text column to the screen
  /** The page's 720 px preview (blob URL) for the scrubber; null if superseded or failed. */
  previewUrl(page: number): Promise<string | null>;
  /** A page's text from pdf.js (for the lookup's context chips). */
  getPageText(page: number): Promise<string>;
  /** The open pdf.js document, for on-demand tools (Clip & Export). */
  getDocument(): PDFDocumentProxy | null;
  /** The PDF's chapters (its outline), flattened; [] when it has none. */
  getOutline(): Promise<OutlineItem[]>;
  /** Draws the visible pages in `theme` ahead of a theme change, so it can swap in at once. */
  prepareTheme(theme: ReaderTheme): Promise<void>;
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
}

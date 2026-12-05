/** 2.5: EPUBs too (read in Spread only). */
export type BookFormat = 'pdf' | 'epub';
/** `black` is the AMOLED theme: pure #000 page and chrome. */
export type ReaderTheme = 'light' | 'sepia' | 'dark' | 'black';
export type Orientation = 'portrait' | 'landscape';

export interface BookRecord {
  id: string; // crypto.randomUUID()
  title: string;
  author?: string;
  format: BookFormat;
  fileSize: number;
  addedAt: number;
  lastOpenedAt: number;
  coverDataUrl?: string; // Optional extracted cover thumbnail
  progress: ReadingProgress;
}

export interface ReadingProgress {
  percentage: number; // 0..100 for library display
  pdfPage?: number; // 1-indexed current page
  /** 2.1: how far down pdfPage the reader is (0 = top), so Classic and Spread open at the same place */
  pdfY?: number;
  /** 2.4: Spread's exact place (block and character on `page`), saved with the `pdfY` it was
   * saved with. pdfY alone is rounded and lands Spread on the paragraph, often a page early on
   * reopening; Spread uses this while page and y still match (Classic hasn't moved since). */
  spot?: { page: number; b: number; c: number; y: number };
  /** 2.5.1, EPUB only: the book's page cut (`EpubBook.flow`) this was saved in; a different one
   * opens at the chapter's start. None (saved by 2.5) is taken as matching. */
  flow?: string;
}

export interface LookupCandidate {
  title: string;
  snippet: string; // Plain text (HTML tags stripped)
  /** The section of `title` the search matched inside, if any. */
  section?: string;
  /** Lowercased title, description and intro, scored against the page's terms to rank the list. */
  rank?: string;
}

/** Text with the search's matched words marked: [text, isMatch][] (JSON-safe for IndexedDB). */
export type MarkedText = Array<[string, boolean]>;

export interface LookupResult {
  query: string;
  title: string;
  description?: string;
  extract: string; // 2-3 sentence summary
  imageUrl?: string;
  imageIsPortrait?: boolean; // taller than wide: anchor to the top so faces aren't cropped
  pageUrl?: string;
  coordinates?: {
    lat: number;
    lon: number;
  };
  /**
   * 'section': no article has this title, but it's covered inside a broader one. `title` is that
   * article, `section` the matching heading and snippet; `pageUrl` links to the section.
   */
  type: 'standard' | 'disambiguation' | 'not_found' | 'section';
  section?: { title: string; snippet: MarkedText };
  candidates?: LookupCandidate[];
  /** How the list was built; lists and sections from older versions are refetched. */
  v?: number;
  cachedAt: number;
}

/** Location info a reader reports for the shell's scrubber. */
export interface ReaderLocation {
  fraction: number; // 0..1
  label?: string; // chapter title or "Page 3 of 120"
  page?: number;
  pageCount?: number;
  zoom?: number; // multiplier of fit-width (1 = 100%)
}

/** A point in the book: a page and how far down it (0 = top edge, 1 = bottom edge). */
export interface BookPoint {
  page: number;
  y: number;
}

/** A clipped passage, as logical coordinates only (never bitmaps). */
export interface ClipRange {
  start: BookPoint;
  end: BookPoint;
}

/** A saved clip: a few hundred bytes, re-exported on demand. */
export interface ClipRecord {
  id: string;
  bookId: string;
  startPage: number;
  startY: number;
  endPage: number;
  endY: number;
  title: string;
  previewText: string;
  createdAt: number;
  /** 2.5.1, EPUB only: the page cut it was saved in (see ReadingProgress.flow) */
  flow?: string;
}

/** 2.6 Perch: what a name on the page is (its dot's colour). */
export type EntityKind = 'person' | 'place' | 'org' | 'event' | 'term'; // event: 2.6.1

/** 2.6 Perch: a name on one page, most mentioned first. */
export interface PageEntity {
  label: string;
  kind: EntityKind;
  count: number;
  /** 2.6.1: on how many of the chapter's pages */
  pages?: number;
}

/** 2.6 Perch: a name across the whole book. */
export interface BookEntity {
  label: string;
  kind: EntityKind;
  pages: number[];
  firstPage: number;
  firstSentence: string;
}

/** 2.6 Perch: a book's index (IndexedDB `perch`, v6), checkpointed every 10 pages. */
export interface PerchRecord {
  bookId: string;
  /** How the names were read (`PERCH_V` in indexer.ts); another way reads the book again. None = 2.6. */
  v?: number;
  indexedPages: number;
  totalPages: number;
  /** EPUB only: the page cut it was read in (`EpubBook.flow`); another cut starts it over. */
  flow?: string;
  entities: Record<string, BookEntity>; // key = lowercased label
  updatedAt: number;
}

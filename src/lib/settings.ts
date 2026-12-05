import { useCallback, useEffect, useState } from 'react';
import type { ReaderTheme } from '../types';

/** 2.1: Classic is the PDF as it is, scrolled; Spread is the text set as a book, page by page. */
export type ReadingMode = 'classic' | 'spread';

/** Spread mode's text sizes, CSS px; `textSize` indexes them. 2.1.0.2: even 10% steps from 80%
 * to 160% of 19 px, so the stepper reads 80, 90, 100, 110… (whole px steps read 79, 89, 100, 111). */
export const TEXT_SIZES = [80, 90, 100, 110, 120, 130, 140, 150, 160].map((pct) => (19 * pct) / 100);
export const DEFAULT_TEXT_SIZE = 2;

/** 2.5.5: Spread's typeface. Serif is Literata (bundled); Sans is the device's own (SF Pro on an
 * iPhone). Classic shows the PDF as printed, so it has no typeface to change. */
export type Typeface = 'serif' | 'sans';

/** 2.7: how the library lays out the books. Expanded is the big covers with titles (the library
 * before 2.7); Shelf stands small covers on shelves; List is one row per book. */
export type LibraryView = 'expanded' | 'shelf' | 'list';
export const LIBRARY_VIEWS: readonly LibraryView[] = ['expanded', 'shelf', 'list'];

export interface Settings {
  theme: ReaderTheme;
  readingMode: ReadingMode;
  textSize: number;
  typeface: Typeface;
  /** 2.2: Classic shows the scrubber in the bottom bar; off, the page column scrolls with the
   * device's own scrolling (its scroll indicator, its momentum, no fling cap). */
  scrubber: boolean;
  /** 2.2.9.13: Spread shows the scrubber; off, there is none (pranjal: on purpose, to watch how
   * people navigate without it). Its own switch, so Classic keeps its choice. */
  spreadScrubber: boolean;
  /** 2.7: the library's layout (Library settings > View) */
  libraryView: LibraryView;
}

const KEY = 'owl.settings.v1';
const THEME_COLOR: Record<ReaderTheme, string> = { light: '#faf7f2', sepia: '#efe5cf', dark: '#161616', black: '#000000' };
const DEFAULTS: Settings = {
  theme: 'light',
  readingMode: 'classic',
  textSize: DEFAULT_TEXT_SIZE,
  typeface: 'serif',
  scrubber: true,
  spreadScrubber: true,
  libraryView: 'expanded',
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      // keep only keys this version knows
      const out = { ...DEFAULTS };
      if (['light', 'sepia', 'dark', 'black'].includes(saved.theme)) out.theme = saved.theme;
      if (saved.readingMode === 'spread') out.readingMode = 'spread';
      if (Number.isInteger(saved.textSize) && saved.textSize >= 0 && saved.textSize < TEXT_SIZES.length)
        out.textSize = saved.textSize;
      if (saved.typeface === 'sans') out.typeface = 'sans';
      if (saved.scrubber === false) out.scrubber = false;
      if (saved.spreadScrubber === false) out.spreadScrubber = false;
      if (LIBRARY_VIEWS.includes(saved.libraryView)) out.libraryView = saved.libraryView;
      return out;
    }
  } catch {
    /* storage unavailable */
  }
  return DEFAULTS;
}

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(load);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.dataset.reading = settings.readingMode; // 2.1.3.16: Spread's own paper
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', THEME_COLOR[settings.theme]);
  }, [settings]);
  const update = useCallback((patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch })), []);
  return [settings, update] as const;
}

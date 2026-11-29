import { useCallback, useEffect, useState } from 'react';
import type { ReaderTheme } from '../types';

/** The only setting left (1.8.5 removed the Pages/Scroll layout and the lookup modes). */
export interface Settings {
  theme: ReaderTheme;
}

const KEY = 'owl.settings.v1';
const THEME_COLOR: Record<ReaderTheme, string> = { light: '#faf7f2', sepia: '#efe5cf', dark: '#161616', black: '#000000' };
const DEFAULTS: Settings = { theme: 'light' };

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      // keep only keys this version knows
      const out = { ...DEFAULTS };
      if (['light', 'sepia', 'dark', 'black'].includes(saved.theme)) out.theme = saved.theme;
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
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', THEME_COLOR[settings.theme]);
  }, [settings]);
  const update = useCallback((patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch })), []);
  return [settings, update] as const;
}

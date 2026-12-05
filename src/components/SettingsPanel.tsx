import { useEffect, useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { ReaderTheme } from '../types';
import {
  TEXT_SIZES,
  DEFAULT_TEXT_SIZE,
  LIBRARY_VIEWS,
  type LibraryView,
  type ReadingMode,
  type Settings,
  type Typeface,
} from '../lib/settings';
import { ChevronRight, ExternalIcon, MinusIcon, PlusIcon, ScissorsIcon, StorageIcon } from './icons';
import { haptic } from '../lib/haptics';
import { HapticSwitch } from './HapticSwitch';

const THEMES: Array<{ id: ReaderTheme; label: string; swatch: string; ink: string }> = [
  { id: 'light', label: 'Light', swatch: '#ffffff', ink: '#1c1917' },
  { id: 'sepia', label: 'Sepia', swatch: '#f4ecd8', ink: '#433422' },
  { id: 'dark', label: 'Dark', swatch: '#121212', ink: '#f3ede3' },
  { id: 'black', label: 'Black', swatch: '#000000', ink: '#f7f3ec' },
];

/** 2.7: the library's layouts, named as they look */
const VIEW_LABEL: Record<LibraryView, string> = { expanded: 'Expanded', shelf: 'Shelf', list: 'List' };

/** 2.5.5: each name set in its own face, so the choice shows itself */
const FACES: Array<{ id: Typeface; label: string; family: string }> = [
  { id: 'serif', label: 'Serif', family: 'var(--font-book)' },
  { id: 'sans', label: 'Sans', family: 'var(--font-sans)' },
];

interface Props {
  open: boolean;
  settings: Settings;
  /** Current PDF zoom relative to the default (1 = default, which is also the furthest out).
   *  Left out in the library, which shows the theme swatches only (2.0.5). */
  zoom?: number;
  /** Theme changes go through the shell, which crossfades them. */
  onTheme: (theme: ReaderTheme) => void;
  /** A theme being switched to: its swatch shows as selected right away. */
  pendingTheme?: ReaderTheme | null;
  /** 1 = in, -1 = out, 0 = back to the default zoom */
  onZoom?: (dir: 1 | -1 | 0) => void;
  /** 2.1: Classic or Spread. */
  onMode?: (mode: ReadingMode) => void;
  /** Spread's text size: 1 = bigger, -1 = smaller, 0 = the default. Shown in Spread instead of Zoom. */
  onTextSize?: (dir: 1 | -1 | 0) => void;
  /** 2.5.5: Spread's typeface, serif or sans. Spread only (Classic shows the PDF's own type). */
  onTypeface?: (typeface: Typeface) => void;
  onClose: () => void;
  /** 2.2: show or hide the scrubber (Classic off = the device's own scrolling; 2.2.9.13: Spread too, its own setting). */
  onScrubber?: (on: boolean) => void;
  /** 2.2, Classic in a browser tab: the PDF itself in the browser's own viewer (its zoom, find, print). */
  onOpenInBrowser?: () => void;
  /** Open this book's saved clips. */
  onClips?: () => void;
  /** 2.5: an EPUB, read in Spread only (no Reading row, no Zoom) */
  epub?: boolean;
  /** 2.7, library only: the library's layout (Expanded, Shelf or List) */
  onView?: (view: LibraryView) => void;
  /** 2.7, library only: opens the Storage sheet */
  onStorage?: () => void;
  label?: string;
  /** Where the panel's top edge sits; the reader's by default. */
  top?: string;
  /** The ⚙ button's centre, from the panel's right edge, so the panel grows from it. */
  originRight?: number;
}

/** Settings popover: clips, theme and zoom in the reader; theme only in the library. */
export default function SettingsPanel(props: Props) {
  const {
    open,
    settings,
    zoom,
    onTheme,
    pendingTheme,
    onZoom,
    onClose,
    onClips,
    onMode,
    onTextSize,
    onTypeface,
    onScrubber,
    onOpenInBrowser,
    onView,
    onStorage,
    epub,
  } = props;
  const spread = epub || settings.readingMode === 'spread';
  const scrubberOn = spread ? settings.spreadScrubber : settings.scrubber;
  const sizePct = Math.round((TEXT_SIZES[settings.textSize] / TEXT_SIZES[DEFAULT_TEXT_SIZE]) * 100);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  const panelRef = useRef<HTMLElement>(null);
  useFocusTrap(panelRef, open);

  return (
    // inert while closed: the panel stays mounted for its animation, but must not take focus
    <div className={`fixed inset-0 z-40 ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open} inert={!open}>
      <div data-part="Scrim" className="absolute inset-0" onClick={onClose} />
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={props.label ?? 'Reading settings'}
        className="settings-panel no-scrollbar absolute rounded-sheet bg-surface p-4 text-fg shadow-[var(--shadow-float)] ring-1 ring-line"
        data-open={open}
        style={{
          top: props.top ?? 'calc(56px + env(safe-area-inset-top))',
          transformOrigin: props.originRight ? `calc(100% - ${props.originRight}px) 0` : undefined,
          right: 'max(12px, env(safe-area-inset-right))',
          width: 'min(340px, calc(100vw - 24px))',
          maxHeight: 'calc(100dvh - 68px - env(safe-area-inset-top) - env(safe-area-inset-bottom))',
          overflowY: 'auto',
          overscrollBehavior: 'contain',
        }}
      >
        {onClips && (
          <button
            data-part="Clips row"
            onClick={onClips}
            className="mb-1 flex h-11 w-full items-center gap-2.5 rounded-xl bg-fill px-3.5 text-left text-[15px] font-medium active:bg-fill-strong"
          >
            <ScissorsIcon size={18} className="text-tint" />
            <span className="flex-1">Clips</span>
            <ChevronRight size={16} className="text-muted" />
          </button>
        )}

        {onMode && (
          <>
            <Label>Reading</Label>
            <div className="seg grid-cols-2" role="radiogroup" aria-label="Reading mode">
              {(['classic', 'spread'] as const).map((m) => (
                <button
                  data-part="Reading switch"
                  key={m}
                  role="radio"
                  aria-checked={settings.readingMode === m}
                  onClick={() => onMode(m)}
                  className={`seg-press h-9 text-[14px] ${settings.readingMode === m ? 'seg-on' : ''}`}
                >
                  {m === 'classic' ? 'Classic' : 'Spread'}
                </button>
              ))}
            </div>
          </>
        )}

        <Label>Theme</Label>
        <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => (
            <button
              data-part="Theme swatches"
              key={t.id}
              role="radio"
              aria-checked={(pendingTheme ?? settings.theme) === t.id}
              aria-label={t.label}
              onClick={() => onTheme(t.id)}
              className={`seg-press flex h-11 items-center justify-center rounded-xl ring-1 ${
                (pendingTheme ?? settings.theme) === t.id ? 'ring-2 ring-accent' : 'ring-line'
              }`}
              style={{ background: t.swatch, color: t.ink }}
            >
              <span className="text-[18px] leading-none">Aa</span>
            </button>
          ))}
        </div>

        {onView && (
          <>
            <Label>View</Label>
            <div className="seg grid-cols-3" role="radiogroup" aria-label="Library view">
              {LIBRARY_VIEWS.map((v) => (
                <button
                  data-part="View switch"
                  key={v}
                  role="radio"
                  aria-checked={settings.libraryView === v}
                  onClick={() => onView(v)}
                  className={`seg-press h-9 text-[14px] ${settings.libraryView === v ? 'seg-on' : ''}`}
                >
                  {VIEW_LABEL[v]}
                </button>
              ))}
            </div>
          </>
        )}

        {onStorage && (
          <button
            data-part="Storage row"
            onClick={onStorage}
            className="mt-4 flex h-11 w-full items-center gap-2.5 rounded-xl bg-fill px-3.5 text-left text-[15px] font-medium active:bg-fill-strong"
          >
            <StorageIcon size={18} className="text-tint" />
            <span className="flex-1">Storage</span>
            <ChevronRight size={16} className="text-muted" />
          </button>
        )}

        {spread && onTypeface && (
          <>
            <Label>Font</Label>
            <div className="seg grid-cols-2" role="radiogroup" aria-label="Font">
              {FACES.map((f) => (
                <button
                  data-part="Font switch"
                  key={f.id}
                  role="radio"
                  aria-checked={settings.typeface === f.id}
                  onClick={() => onTypeface(f.id)}
                  className={`seg-press h-9 text-[14px] ${settings.typeface === f.id ? 'seg-on' : ''}`}
                  style={{ fontFamily: f.family }}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </>
        )}

        {spread && onTextSize && (
          <>
            <Label>Text size</Label>
            <Stepper
              part="Text size stepper"
              value={`${sizePct}%`}
              onValue={() => onTextSize(0)}
              valueLabel={`Text size ${sizePct}%. Default size`}
              onMinus={() => onTextSize(-1)}
              minusDisabled={settings.textSize <= 0}
              onPlus={() => onTextSize(1)}
              plusDisabled={settings.textSize >= TEXT_SIZES.length - 1}
              minusLabel="Smaller text"
              plusLabel="Larger text"
            />
          </>
        )}

        {!spread && onZoom && zoom !== undefined && (
          <>
            <Label>Zoom</Label>
            <Stepper
              part="Zoom stepper"
              value={`${Math.round(zoom * 100)}%`}
              onValue={() => onZoom(0)}
              valueLabel={`Zoom ${Math.round(zoom * 100)}%. Default zoom`}
              onMinus={() => onZoom(-1)}
              minusDisabled={zoom <= 1.001}
              onPlus={() => onZoom(1)}
              minusLabel="Zoom out"
              plusLabel="Zoom in"
            />
          </>
        )}

        {(onScrubber || (!spread && onOpenInBrowser)) && (
          <div className="mt-4 flex flex-col gap-1">
            {onScrubber && (
              <button
                data-part="Scrubber switch"
                role="switch"
                aria-checked={scrubberOn}
                onClick={() => {
                  haptic('tick');
                  onScrubber(!scrubberOn);
                }}
                className="relative flex h-11 w-full items-center rounded-xl bg-fill px-3.5 text-left text-[15px] font-medium active:bg-fill-strong"
              >
                <span className="flex-1">Scrubber</span>
                <span className="owl-switch" data-on={scrubberOn || undefined} aria-hidden />
                <HapticSwitch />
              </button>
            )}
            {!spread && onOpenInBrowser && (
              <button
                data-part="Open in browser row"
                onClick={onOpenInBrowser}
                className="flex h-11 w-full items-center gap-2.5 rounded-xl bg-fill px-3.5 text-left text-[15px] font-medium active:bg-fill-strong"
              >
                <span className="flex-1">Open in browser</span>
                <ExternalIcon size={16} className="text-muted" />
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="mt-4 mb-2 text-[12px] font-semibold tracking-wider text-muted uppercase first:mt-0">{children}</div>;
}

function Stepper(props: {
  part: 'Zoom stepper' | 'Text size stepper';
  value: string;
  onValue?: () => void;
  valueLabel?: string;
  onMinus: () => void;
  minusDisabled?: boolean;
  onPlus: () => void;
  plusDisabled?: boolean;
  minusLabel: string;
  plusLabel: string;
}) {
  const btn = 'flex h-9 items-center justify-center rounded-lg text-fg active:bg-fill-strong';
  return (
    <div data-part={props.part} className="seg grid-cols-[1fr_1.4fr_1fr] items-center">
      <button
        data-part={props.part}
        className={`${btn} disabled:opacity-30`}
        onClick={props.onMinus}
        disabled={props.minusDisabled}
        aria-label={props.minusLabel}
      >
        <MinusIcon size={18} />
      </button>
      {props.onValue ? (
        <button
          data-part={props.part}
          className={`${btn} text-[14px] font-medium tabular-nums`}
          onClick={props.onValue}
          aria-label={props.valueLabel}
        >
          {props.value}
        </button>
      ) : (
        <div className="text-center text-[14px] font-medium text-fg tabular-nums">{props.value}</div>
      )}
      <button
        data-part={props.part}
        className={`${btn} disabled:opacity-30`}
        onClick={props.onPlus}
        disabled={props.plusDisabled}
        aria-label={props.plusLabel}
      >
        <PlusIcon size={18} />
      </button>
    </div>
  );
}

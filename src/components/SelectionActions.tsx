import type { ReactNode } from 'react';
import type { Orientation } from '../types';
import { SearchIcon } from './icons';

const MAX = 28;
export function truncateLabel(text: string) {
  if (text.length <= MAX) return text;
  const cut = text.slice(0, MAX);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > MAX * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd() + '…';
}

/**
 * Where the selection's buttons float: a fixed safe zone (bottom-centre in portrait, bottom-right in
 * landscape), so they never collide with iOS's own selection callout next to the words. It only
 * places them: each pill decides for itself whether to show (audit M6).
 */
export default function SelectionActions({
  orientation,
  lift = 0,
  children,
}: {
  orientation: Orientation;
  /** Extra bottom offset (px) while the reader's bottom bar is showing. */
  lift?: number;
  children: ReactNode;
}) {
  const position =
    orientation === 'portrait'
      ? { left: '50%', bottom: 'calc(24px + env(safe-area-inset-bottom))', transform: `translateX(-50%) translateY(${-lift}px)` }
      : {
          right: 'calc(20px + env(safe-area-inset-right))',
          bottom: 'calc(20px + env(safe-area-inset-bottom))',
          transform: `translateY(${-lift}px)`,
        };
  return (
    <div className="fixed z-40 flex items-center gap-2" style={{ ...position, transition: 'transform 380ms var(--ease-ios)' }}>
      {children}
    </div>
  );
}

const PILL =
  'no-callout animate-pill-in flex h-12 items-center rounded-full bg-pill text-[15px] font-medium text-pill-fg shadow-[0_2px_10px_-2px_rgb(0_0_0/0.16)]';

/**
 * Fires on pointerdown (and stops the default) so the tap can't first collapse the selection,
 * which would hide the pill (and lose the range Clip reads) before a click arrives.
 */
function pressProps(action: () => void) {
  return {
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      action();
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        action();
      }
    },
  };
}

/** "Look up “…”" for a short selection. */
export function LookupPill({ text, onLookup }: { text: string; onLookup: (text: string) => void }) {
  return (
    <button
      data-part="Look up pill"
      key={text}
      type="button"
      className={`${PILL} max-w-[86vw] gap-2 pr-5 pl-4`}
      {...pressProps(() => onLookup(text))}
      aria-label={`Look up ${text}`}
    >
      <SearchIcon size={18} strokeWidth={2.5} className="shrink-0" />
      <span className="truncate">Look up “{truncateLabel(text)}”</span>
    </button>
  );
}

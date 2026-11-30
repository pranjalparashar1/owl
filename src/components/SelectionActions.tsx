import { useEffect, useState, type ReactNode } from 'react';
import type { Orientation } from '../types';
import { SearchIcon } from './icons';

const MAX = 28;
export function truncateLabel(text: string) {
  if (text.length <= MAX) return text;
  const cut = text.slice(0, MAX);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > MAX * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd() + '…';
}

/** How far up from the screen's foot the pill zone reaches: offset + pill + a little air. */
const ZONE = 24 + 48 + 16;

let probe: HTMLDivElement | null = null;
/** env(safe-area-inset-bottom) in px (34 on a Face ID iPhone in portrait). */
function bottomInset() {
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)';
    document.body.appendChild(probe);
  }
  return parseFloat(getComputedStyle(probe).paddingBottom) || 0;
}

/** True when the selected words sit where the pill would float, so it must go to the top. */
function useSelectionLow(liftPx: number) {
  const [low, setLow] = useState(false);
  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      const sel = document.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return;
      const rects = [...sel.getRangeAt(0).getClientRects()].filter((r) => r.width || r.height);
      if (!rects.length) return;
      const bottom = Math.max(...rects.map((r) => r.bottom));
      const inset = bottomInset();
      setLow(bottom > window.innerHeight - inset - liftPx - ZONE);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    document.addEventListener('selectionchange', schedule);
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('selectionchange', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [liftPx]);
  return low;
}

/**
 * Where the selection's buttons float: a fixed safe zone (bottom-centre in portrait, bottom-right in
 * landscape), so they never collide with iOS's own selection callout next to the words. It only
 * places them: each pill decides for itself whether to show (audit M6).
 * 2.1.2.4 (pranjal): when the selected words are down in that zone the pill would cover them, so
 * it goes to the top of the screen instead (clear of iOS's edge blur, rule 28). iOS puts its own
 * callout above words near the foot, so the top stays clear of it too.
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
  const low = useSelectionLow(lift);
  // below the top bar when the bars are up (lift says they are)
  const top = `calc(env(safe-area-inset-top) * 1.45 + ${12 + lift}px)`;
  const position =
    orientation === 'portrait'
      ? low
        ? { left: '50%', top, transform: 'translateX(-50%)' }
        : {
            left: '50%',
            bottom: 'calc(24px + env(safe-area-inset-bottom))',
            transform: `translateX(-50%) translateY(${-lift}px)`,
          }
      : low
        ? { right: 'calc(20px + env(safe-area-inset-right))', top }
        : {
            right: 'calc(20px + env(safe-area-inset-right))',
            bottom: 'calc(20px + env(safe-area-inset-bottom))',
            transform: `translateY(${-lift}px)`,
          };
  return (
    <div
      data-at={low ? 'top' : 'bottom'}
      className="fixed z-40 flex items-center gap-2"
      style={{ ...position, transition: 'transform 380ms var(--ease-ios)' }}
    >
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

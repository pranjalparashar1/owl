import { useEffect, useLayoutEffect, useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { OutlineItem } from './readerTypes';
import { CheckIcon } from './icons';

interface Props {
  items: OutlineItem[];
  page: number;
  onPick: (page: number) => void;
  onClose: () => void;
  /**
   * 2.7.6: hung inside a box that is fixed on screen (the gallery's sticky head, whose scroller
   * is the containing block for anything fixed in it): the menu drops from that box's top-left
   * edge, `top` px down, instead of from the middle of the reader's bar.
   */
  under?: { top: number };
}

/** The chapter list under the title, like an iOS pull-down menu. */
export default function ChapterMenu({ items, page, onPick, onClose, under }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);
  // the chapter you're in: the last one starting at or before this page
  let current = -1;
  items.forEach((c, i) => {
    if (c.page <= page) current = i;
  });
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: 'center' });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className={under ? 'absolute inset-x-0 top-0 z-10 h-[100dvh]' : 'fixed inset-0 z-40'}>
      {/* touch-action none: a swipe on the scrim doesn't scroll the gallery behind it */}
      <div data-part="Scrim" className="absolute inset-0 touch-none" onClick={onClose} />
      <div
        ref={ref}
        role="menu"
        aria-label="Chapters"
        className={`chapter-menu no-scrollbar absolute overflow-y-auto overscroll-contain rounded-sheet bg-surface py-1.5 text-fg shadow-[var(--shadow-float)] ring-1 ring-line ${under ? 'chapter-menu-under' : 'left-1/2'}`}
        style={
          under
            ? {
                top: under.top,
                left: 'max(12px, env(safe-area-inset-left))',
                width: 'min(320px, calc(100vw - 24px))',
                maxHeight: 'min(60dvh, 520px)',
              }
            : {
                top: 'calc(54px + env(safe-area-inset-top) * 1.25)',
                width: 'min(320px, calc(100vw - 24px))',
                marginLeft: 'calc(min(320px, calc(100vw - 24px)) / -2)',
                maxHeight: 'min(60dvh, 520px)',
              }
        }
      >
        {items.map((c, i) => (
          <button
            data-part="Chapter menu"
            key={`${i}-${c.page}`}
            role="menuitem"
            aria-current={i === current}
            onClick={() => onPick(c.page)}
            className="flex w-full items-center gap-2 py-2.5 pr-4 text-left text-[15px] active:bg-fill"
            style={{ paddingLeft: 14 + c.depth * 16 }}
          >
            <span className="w-4 shrink-0 text-accent">{i === current && <CheckIcon size={15} />}</span>
            <span className={`min-w-0 flex-1 truncate ${c.depth ? 'text-[14px]' : 'font-medium'}`}>{c.title}</span>
            <span className="shrink-0 text-[13px] text-muted tabular-nums">{c.page}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

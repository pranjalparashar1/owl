import { useEffect, useRef, useState } from 'react';
import { applyUpdate, dismissUpdate, takeUpdateArrival, useUpdateAvailable, type UpdateScreen } from '../lib/pwaUpdate';
import { CloseIcon, OwlMark } from './icons';
import { prefersReducedMotion } from '../hooks/useFocusTrap';

/** 2.1.3: after Update, the whole pill shrinks into a round button and the tick draws inside it
 * (2.0.3.7 grew a separate tick inside the pill, off its right edge); then the screen fades to the
 * updating screen and the app reloads under it. */
const TICK_MS = 900;
const CURTAIN_IN_MS = 220;
/** After the reload, the skeleton pulses this long before the real screen shows through. */
const ARRIVE_HOLD_MS = 800;
const CURTAIN_OUT_MS = 320;

/** Read once, as the app starts: an update just reloaded it. */
const ARRIVAL = takeUpdateArrival();

const screenNow = (): UpdateScreen => (/^#\/book\//.test(location.hash) ? 'reader' : 'library');

/** "New version · Update", a compact pill below the top bar, clear of the scrubber and the Look up pill. */
export default function UpdatePill() {
  const available = useUpdateAvailable();
  const [phase, setPhase] = useState<'ask' | 'done' | 'curtain'>('ask');
  const [screen, setScreen] = useState<UpdateScreen>('library');
  const pill = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (phase === 'done') {
      const t = window.setTimeout(() => setPhase('curtain'), prefersReducedMotion() ? 250 : TICK_MS);
      return () => window.clearTimeout(t);
    }
  }, [phase]);

  return (
    <>
      {available && phase !== 'curtain' && (
        <div
          ref={pill}
          role="status"
          className="update-pill animate-pill-in fixed left-1/2 z-[70] flex w-max -translate-x-1/2 items-center gap-1 overflow-hidden rounded-full bg-surface py-1.5 pr-1.5 pl-4 text-[14px] whitespace-nowrap text-fg ring-1 ring-line"
          style={{ top: 'calc(env(safe-area-inset-top) * 1.25 + 60px)' }}
        >
          <span className="update-content mr-2">New version</span>
          <button
            data-part="Update pill"
            onClick={() => {
              setScreen(screenNow());
              merge(pill.current);
              setPhase('done');
            }}
            disabled={phase !== 'ask'}
            className="update-content rounded-full bg-cta px-3.5 py-1.5 text-[14px] font-semibold text-cta-fg"
          >
            Update
          </button>
          <button
            data-part="Update pill"
            onClick={dismissUpdate}
            disabled={phase !== 'ask'}
            className="update-content rounded-full p-1.5 text-muted"
            aria-label="Dismiss update"
          >
            <CloseIcon size={16} />
          </button>
          {phase === 'done' && <UpdateTick />}
        </div>
      )}
      {phase === 'curtain' && <UpdateCurtain screen={screen} onShown={() => applyUpdate(screen)} />}
      <ArrivalCurtain />
    </>
  );
}

/** The pill shrinks, around its own centre, to a circle as tall as it is, and fills with the
 * button's colour. Its width is pinned in pixels first so the shrink has a start to run from. */
function merge(el: HTMLDivElement | null) {
  if (!el) return;
  const { width, height } = el.getBoundingClientRect();
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
  void el.offsetWidth; // commit the start width before the transition's end
  el.classList.add('update-merge');
  el.style.width = `${height}px`;
}

/** The tick, centred in the circle the pill became; drawn by a sliding window (two opposite
 * translates), so only transform and opacity move. */
function UpdateTick() {
  return (
    <span className="update-tick" role="img" aria-label="Updating">
      <span className="update-tick-window">
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M4.5 12.5l5 5L19.5 7" />
        </svg>
      </span>
    </span>
  );
}

/** The updating screen: fades in over the app, then the update reloads under it. */
function UpdateCurtain({ screen, onShown }: { screen: UpdateScreen; onShown: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onShown, prefersReducedMotion() ? 0 : CURTAIN_IN_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);
  return <ScreenSkeleton screen={screen} className="update-curtain-in" />;
}

/** After the reload: the same screen, painted first, pulses for a moment, then fades away. */
function ArrivalCurtain() {
  const [state, setState] = useState<'hold' | 'out' | 'gone'>(ARRIVAL ? 'hold' : 'gone');
  useEffect(() => {
    if (state === 'gone') return;
    const reduce = prefersReducedMotion();
    const t =
      state === 'hold'
        ? window.setTimeout(() => setState('out'), reduce ? 200 : ARRIVE_HOLD_MS)
        : window.setTimeout(() => setState('gone'), reduce ? 0 : CURTAIN_OUT_MS);
    return () => window.clearTimeout(t);
  }, [state]);
  if (state === 'gone' || !ARRIVAL) return null;
  return <ScreenSkeleton screen={ARRIVAL} className={state === 'out' ? 'update-curtain-out' : undefined} />;
}

/** A pulsing outline of the screen being loaded: the library's shelf, or a page of the book. */
function ScreenSkeleton({ screen, className }: { screen: UpdateScreen; className?: string }) {
  return (
    <div
      role="status"
      aria-label="Updating Owl"
      className={`update-curtain fixed inset-0 z-[80] overflow-hidden ${screen === 'reader' ? 'bg-[var(--reader-bg)]' : 'bg-bg'} ${className ?? ''}`}
    >
      {screen === 'library' ? (
        <>
          <div className="pt-safe-bar border-b border-line bg-chrome">
            <div className="px-safe mx-auto flex h-14 max-w-5xl items-center justify-between">
              <div className="flex items-center gap-2.5">
                <OwlMark size={28} />
                <span className="font-serif text-[21px] font-semibold tracking-tight">Owl</span>
              </div>
              <div className="skeleton h-9 w-[118px] rounded-full!" />
            </div>
          </div>
          <div className="px-safe mx-auto max-w-5xl pt-5">
            <div className="skeleton mb-3 h-3.5 w-16" />
            <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-x-4 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i}>
                  <div className="skeleton aspect-[2/3] rounded-md!" />
                  <div className="skeleton mt-2 h-3.5 w-4/5" />
                  <div className="skeleton mt-1.5 h-3 w-1/2" />
                </div>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="px-safe mx-auto max-w-xl pt-[calc(env(safe-area-inset-top)*1.25+28px)]">
          <div className="px-6">
            {Array.from({ length: 18 }, (_, i) => (
              <div key={i} className="skeleton mb-3.5 h-3" style={{ width: i % 6 === 5 ? '58%' : '100%' }} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

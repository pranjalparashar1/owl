import { useRef, useState } from 'react';

/** Fine scrub speeds, by how far the finger has slid up off the track (like iOS Music). */
export type ScrubSpeed = 1 | 0.5 | 0.25 | 0;
const SPEED_AT: [number, ScrubSpeed][] = [
  [150, 0], // fine: about one page per 8 px
  [100, 0.25],
  [50, 0.5],
];
const FINE_PX_PER_PAGE = 8;
const SNAP_PX = 8; // at full speed, the knob sticks to a chapter start this close to it
const GRAB_PX = 22; // a press this close to the knob grabs it; further away, the knob jumps there first
const KNOB = 18; // 2.1.3.5: was 24 (pranjal: smaller)

interface Props {
  value: number;
  max: number;
  disabled: boolean;
  /** Chapter starts (pages), drawn as notches in the track. */
  ticks: number[];
  onInput: (page: number, speed: ScrubSpeed) => void;
  onCommit: () => void;
  label: string;
}

/**
 * 2.1.3.3: the scrubber, drawn by Owl (it was a native range input). Drag the knob, or press the
 * track to jump there. Sliding the finger up while dragging slows it to ½, ¼, then a page at a
 * time; at full speed it sticks to chapter starts. Lets go = the page turns (onCommit).
 */
export default function Scrubber({ value, max, disabled, ticks, onInput, onCommit, label }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ v: number; x: number; id: number } | null>(null);
  /** 2.1.3.5: the chapter breaks show only while dragging; at rest the bar is one plain track. */
  const [dragging, setDragging] = useState(false);
  const span = Math.max(1, max - 1);
  const frac = (n: number) => (n - 1) / span;
  const fill = max > 1 ? frac(value) * 100 : 0;

  const geom = () => {
    const r = trackRef.current!.getBoundingClientRect();
    return { r, w: Math.max(1, r.width - KNOB) };
  };
  const clamp = (v: number) => Math.min(max, Math.max(1, v));
  const emit = (v: number, speed: ScrubSpeed, ppx: number) => {
    let n = Math.round(v);
    if (speed === 1)
      for (const t of ticks)
        if (Math.abs(t - v) / ppx < SNAP_PX) {
          n = t;
          break;
        }
    onInput(n, speed);
  };

  const down = (e: React.PointerEvent) => {
    if (disabled || drag.current || e.button > 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { r, w } = geom();
    const knobX = r.left + KNOB / 2 + frac(value) * w;
    const v = Math.abs(e.clientX - knobX) <= GRAB_PX ? value : clamp(1 + ((e.clientX - r.left - KNOB / 2) / w) * span);
    drag.current = { v, x: e.clientX, id: e.pointerId };
    setDragging(true);
    emit(v, 1, span / w);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const { r, w } = geom();
    const ppx = span / w; // pages per px at full speed
    const lift = r.top - e.clientY;
    const speed = SPEED_AT.find(([px]) => lift >= px)?.[1] ?? 1;
    const step = speed === 0 ? Math.min(ppx * 0.1, 1 / FINE_PX_PER_PAGE) : ppx * speed;
    d.v = clamp(d.v + (e.clientX - d.x) * step);
    d.x = e.clientX;
    emit(d.v, speed, ppx);
  };
  const up = (e: React.PointerEvent) => {
    if (!drag.current || e.pointerId !== drag.current.id) return;
    drag.current = null;
    setDragging(false);
    onCommit();
  };
  const key = (e: React.KeyboardEvent) => {
    const by: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };
    let n: number | null = null;
    if (e.key in by) n = value + by[e.key];
    else if (e.key === 'Home') n = 1;
    else if (e.key === 'End') n = max;
    if (n === null || disabled) return;
    e.preventDefault();
    onInput(clamp(n), 1);
  };

  return (
    <div
      ref={trackRef}
      data-part="Scrubber"
      role="slider"
      tabIndex={disabled ? -1 : 0}
      className="scrubber no-callout min-w-0 flex-1"
      data-dragging={dragging || undefined}
      onContextMenu={(e) => e.preventDefault()}
      aria-label="Page"
      aria-valuemin={1}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={label}
      aria-disabled={disabled || undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
      onKeyDown={key}
      onKeyUp={(e) =>
        e.key in { ArrowRight: 1, ArrowUp: 1, ArrowLeft: 1, ArrowDown: 1, PageUp: 1, PageDown: 1, Home: 1, End: 1 } && onCommit()
      }
    >
      <div className="scrubber-track" style={{ ['--fill' as string]: `${fill}%` }}>
        {max > 1 && ticks.length > 0 && (
          <div className="scrubber-chapters" style={{ background: chapterBands(ticks.map(frac), fill) }} aria-hidden />
        )}
      </div>
      <div className="scrubber-knob" style={{ left: `calc(${KNOB / 2}px + (100% - ${KNOB}px) * ${fill / 100})` }} aria-hidden />
    </div>
  );
}

/**
 * 2.1.3.9: chapters as bands of two owl colours, this theme's accent and another owl's
 * (`--scrub-alt`), alternating at each chapter start. No gaps, so the line never looks broken.
 * Read past the knob at full strength, ahead of it faint.
 */
function chapterBands(starts: number[], fill: number): string {
  const edges = [0, ...starts.map((f) => f * 100), 100];
  const stops: string[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const [a, b] = [edges[i], edges[i + 1]];
    const c = i % 2 ? 'var(--scrub-alt)' : 'var(--scrub-fill)';
    const ahead = `color-mix(in srgb, ${c} 42%, transparent)`;
    const cut = Math.min(b, Math.max(a, fill));
    if (cut > a) stops.push(`${c} ${a}%`, `${c} ${cut}%`);
    if (b > cut) stops.push(`${ahead} ${cut}%`, `${ahead} ${b}%`);
  }
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

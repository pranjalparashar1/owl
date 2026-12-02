import { useRef, useState } from 'react';

const GRAB_PX = 22; // a press this close to the knob grabs it; further away, the knob jumps there first
const KNOB = 18; // 2.1.3.5: was 24 (pranjal: smaller)

interface Props {
  value: number;
  max: number;
  disabled: boolean;
  onInput: (page: number) => void;
  onCommit: () => void;
  label: string;
}

/**
 * 2.1.3.3: the scrubber, drawn by Owl (it was a native range input). Drag the knob, or press the
 * track to jump there. Lets go = the page turns (onCommit). 2.2.9.13 (pranjal): no chapter bands,
 * no chapter snapping, no fine scrub: one plain track.
 */
export default function Scrubber({ value, max, disabled, onInput, onCommit, label }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ v: number; x: number; id: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const span = Math.max(1, max - 1);
  const frac = (n: number) => (n - 1) / span;
  const fill = max > 1 ? frac(value) * 100 : 0;

  const geom = () => {
    const r = trackRef.current!.getBoundingClientRect();
    return { r, w: Math.max(1, r.width - KNOB) };
  };
  const clamp = (v: number) => Math.min(max, Math.max(1, v));
  const emit = (v: number) => onInput(Math.round(v));

  const down = (e: React.PointerEvent) => {
    if (disabled || drag.current || e.button > 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { r, w } = geom();
    const knobX = r.left + KNOB / 2 + frac(value) * w;
    const v = Math.abs(e.clientX - knobX) <= GRAB_PX ? value : clamp(1 + ((e.clientX - r.left - KNOB / 2) / w) * span);
    drag.current = { v, x: e.clientX, id: e.pointerId };
    setDragging(true);
    emit(v);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const { w } = geom();
    d.v = clamp(d.v + ((e.clientX - d.x) * span) / w);
    d.x = e.clientX;
    emit(d.v);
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
    onInput(clamp(n));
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
      <div className="scrubber-track" style={{ ['--fill' as string]: `${fill}%` }} />
      <div className="scrubber-knob" style={{ left: `calc(${KNOB / 2}px + (100% - ${KNOB}px) * ${fill / 100})` }} aria-hidden />
    </div>
  );
}

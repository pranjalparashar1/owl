/**
 * Developer mode (2.1.2): an owl on every screen that opens Borders, Labels, Frames, the state
 * readout and Exit. It lives in its own React root (#owl-dev) on top of the app, pointer-events
 * none except the owl, its menu and the scan card, so the app never re-renders for it. This
 * chunk loads only while the flag is on (flag.ts); off, Owl runs no part of it.
 */
import { useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CheckIcon, OwlMark } from '../../components/icons';
import { setDev } from './flag';
import { startBorders } from './borders';
import { startScanner } from './scanner';
import { DEV_ROOT, PARTS, collectBoxes, partOf, readState, rolesOf, targetOf, type State } from './measure';

interface Prefs {
  borders?: boolean;
  labels?: boolean;
  frames?: boolean;
  side?: 'left' | 'right';
  /** the owl's height, as a fraction of the screen */
  y?: number;
}
const KEY = 'owl.dev';
function loadPrefs(): Prefs {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

let root: Root | null = null;
let host: HTMLElement | null = null;

export function mountDev() {
  if (root) return;
  host = document.createElement('div');
  host.id = DEV_ROOT;
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:none';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(<DevMode host={host} />);
  // for tests/e2e/dev-2.1.2.spec.ts: what Borders sees, as data
  (window as unknown as { owlDev: unknown }).owlDev = { audit };
}

function audit() {
  const { boxes, overlaps } = collectBoxes();
  return {
    parts: boxes.map((b) => ({
      name: b.name,
      target: b.target,
      small: b.small,
      w: Math.round(b.r.width),
      h: Math.round(b.r.height),
      is: (b.el.getAttribute('aria-label') ?? b.el.textContent ?? '').trim().slice(0, 40) || b.el.tagName.toLowerCase(),
    })),
    overlaps: overlaps.length,
  };
}

function exitDev() {
  setDev(false);
  const r = root;
  root = null;
  // unmount after this event finishes, so effects tear down their listeners cleanly
  queueMicrotask(() => {
    r?.unmount();
    host?.remove();
    host = null;
  });
}

interface Scan {
  name: string | null;
  what?: string;
  code?: string;
  label: string;
  tag: string;
  w: number;
  h: number;
  target: boolean;
  /** the part that takes the tap, when it's a bigger one around this (the page column) */
  tapTo?: string;
  colours: { text: string; bg: string };
  rect: DOMRect;
  partRect?: DOMRect;
  y: number;
}

function describe(el: Element, y: number): Scan {
  const part = partOf(el);
  const target = targetOf(el);
  // the most specific of the two: a page inside the page column, a button inside a sheet
  const subject = target && !(part && part.el !== target && target.contains(part.el)) ? target : (part?.el ?? el);
  const rect = subject.getBoundingClientRect();
  const row = part ? PARTS.get(part.name) : undefined;
  const label = (subject.getAttribute('aria-label') ?? (subject === target ? subject.textContent : '') ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  const cls = typeof subject.className === 'string' ? subject.className.split(' ').filter(Boolean).slice(0, 2) : [];
  return {
    name: part?.name ?? null,
    what: row?.what,
    code: row?.code,
    label: label.length > 48 ? `${label.slice(0, 47)}…` : label,
    tag: `<${subject.tagName.toLowerCase()}${cls.length ? ` .${cls.join(' .')}` : ''}>`,
    w: Math.round(rect.width),
    h: Math.round(rect.height),
    target: subject === target,
    tapTo: target && subject !== target ? (partOf(target)?.name ?? target.tagName.toLowerCase()) : undefined,
    colours: rolesOf(subject),
    rect,
    partRect: part && part.el !== subject ? part.el.getBoundingClientRect() : undefined,
    y,
  };
}

function DevMode({ host }: { host: HTMLElement }) {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [menu, setMenu] = useState(false);
  const [scan, setScan] = useState<Scan | null>(null);
  const set = (p: Partial<Prefs>) => setPrefs((s) => ({ ...s, ...p }));

  useEffect(() => {
    try {
      if (localStorage.getItem(KEY) !== null) localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* storage unavailable */
    }
  }, [prefs]);
  useEffect(() => (prefs.borders ? startBorders(host) : undefined), [prefs.borders, host]);
  useEffect(() => {
    if (!prefs.labels) return setScan(null);
    return startScanner((el, _x, y) => setScan(describe(el, y)));
  }, [prefs.labels]);

  const toggle = (k: 'borders' | 'labels' | 'frames') => {
    set({ [k]: !prefs[k] });
    setMenu(false);
  };

  return (
    <>
      {scan && <ScanView scan={scan} onClose={() => setScan(null)} />}
      <OwlDock
        prefs={prefs}
        active={!!(prefs.borders || prefs.labels || prefs.frames)}
        onTap={() => setMenu((m) => !m)}
        onMoved={(side, y) => set({ side, y })}
        menu={menu ? <DevMenu prefs={prefs} onToggle={toggle} onClose={() => setMenu(false)} /> : null}
      />
    </>
  );
}

const SIDE = { left: 'max(8px, env(safe-area-inset-left))', right: 'max(8px, env(safe-area-inset-right))' };

function OwlDock(props: {
  prefs: Prefs;
  active: boolean;
  onTap: () => void;
  onMoved: (side: 'left' | 'right', y: number) => void;
  menu: React.ReactNode;
}) {
  const side = props.prefs.side ?? 'right';
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const y = props.prefs.y ?? 0.62;
  const top = drag
    ? `${drag.y - 22}px`
    : `clamp(calc(env(safe-area-inset-top) * 1.45 + 8px), calc(${y * 100}% - 22px), calc(100% - env(safe-area-inset-bottom) - 52px))`;
  const upper = (drag?.y ?? y * innerHeight) < innerHeight / 2;

  return (
    <>
      <div
        className="fixed"
        style={{
          top,
          ...(drag ? { left: drag.x - 22 } : { [side]: SIDE[side] }),
          transition: drag ? 'none' : 'top 300ms var(--ease-ios)',
        }}
      >
        {props.prefs.frames && <FrameMeter side={side} />}
        <button
          data-part="Owl dev button"
          aria-label="Developer mode"
          aria-haspopup="menu"
          className={`pointer-events-auto flex h-11 w-11 touch-none items-center justify-center rounded-full bg-surface shadow-[var(--shadow-float)] ${
            props.active ? 'ring-2 ring-accent' : 'ring-1 ring-line'
          }`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = { x: e.clientX, y: e.clientY, moved: false };
          }}
          onPointerMove={(e) => {
            const s = start.current;
            if (!s) return;
            if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 8) return;
            s.moved = true;
            setDrag({ x: e.clientX, y: e.clientY });
          }}
          onPointerUp={(e) => {
            const s = start.current;
            start.current = null;
            if (s?.moved) {
              setDrag(null);
              props.onMoved(
                e.clientX < innerWidth / 2 ? 'left' : 'right',
                Math.min(0.95, Math.max(0.05, e.clientY / innerHeight)),
              );
            } else props.onTap();
          }}
          onPointerCancel={() => {
            start.current = null;
            setDrag(null);
          }}
        >
          <span className="overflow-hidden rounded-[9px]">
            <OwlMark size={30} />
          </span>
        </button>
      </div>
      {props.menu && (
        <div
          className="fixed flex flex-col"
          style={{
            [side]: `calc(${SIDE[side]} + 52px)`,
            ...(upper ? { top } : { bottom: `calc(100% - (${top}) - 44px)` }),
            maxHeight: 'calc(100% - env(safe-area-inset-top) * 1.45 - env(safe-area-inset-bottom) - 16px)',
          }}
        >
          {props.menu}
        </div>
      )}
    </>
  );
}

function DevMenu(props: { prefs: Prefs; onToggle: (k: 'borders' | 'labels' | 'frames') => void; onClose: () => void }) {
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () => readState().then((s) => alive && setState(s));
    read();
    const t = window.setInterval(read, 1000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  const rows = [
    ['borders', 'Borders', 'Hitboxes; red under 44 pt'],
    ['labels', 'Labels', 'Taps name what they hit'],
    ['frames', 'Frames', 'fps of the main thread'],
  ] as const;

  return (
    <>
      <div data-part="Scrim" className="pointer-events-auto fixed inset-0" onClick={props.onClose} />
      <div
        role="menu"
        aria-label="Developer mode"
        className="animate-pill-in no-scrollbar pointer-events-auto relative max-h-full w-[min(288px,calc(100vw-88px))] overflow-y-auto overscroll-contain rounded-sheet bg-surface p-3 text-fg shadow-[var(--shadow-float)] ring-1 ring-line"
      >
        <div className="space-y-1.5">
          {rows.map(([k, title, sub]) => (
            <button
              key={k}
              data-part="Dev menu"
              role="menuitemcheckbox"
              aria-checked={!!props.prefs[k]}
              onClick={() => props.onToggle(k)}
              className="flex min-h-11 w-full items-center gap-3 rounded-xl bg-fill px-3.5 py-2 text-left active:bg-fill-strong"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">{title}</span>
                <span className="block text-[12px] text-muted">{sub}</span>
              </span>
              <span className="w-5 text-accent">{props.prefs[k] && <CheckIcon size={18} />}</span>
            </button>
          ))}
        </div>
        <dl data-part="State readout" className="mt-3 space-y-0.5 px-1 text-[12px] leading-4 tabular-nums">
          {state?.lines.map(([k, v]) => (
            <div key={k} className="flex gap-2">
              <dt className="w-[86px] shrink-0 text-muted">{k}</dt>
              <dd className="min-w-0 break-words">{v}</dd>
            </div>
          ))}
        </dl>
        <button
          data-part="Dev menu"
          onClick={exitDev}
          className="mt-3 h-11 w-full rounded-xl bg-fill text-[15px] font-semibold text-danger active:bg-fill-strong"
        >
          Exit developer mode
        </button>
      </div>
    </>
  );
}

function ScanView({ scan, onClose }: { scan: Scan; onClose: () => void }) {
  const r = scan.rect;
  const p = scan.partRect;
  const small = scan.target && (scan.w < 44 || scan.h < 44);
  const rows: Array<[string, React.ReactNode]> = [
    ['Is', scan.label ? `“${scan.label}”` : scan.tag],
    [
      'Size',
      <>
        {scan.w} × {scan.h} pt
        {scan.target ? (
          small ? (
            <span className="font-semibold text-danger"> · under 44</span>
          ) : (
            <span className="text-muted"> · tap target</span>
          )
        ) : (
          <span className="text-muted">{scan.tapTo ? ` · taps go to the ${scan.tapTo}` : ' · not tappable'}</span>
        )}
      </>,
    ],
    ['Code', scan.code ?? scan.tag],
    ['Colours', `text ${scan.colours.text}${scan.colours.bg ? ` · ${scan.colours.bg.replace(/^on /, 'on ')}` : ''}`],
  ];
  return (
    <>
      {p && (
        <div
          className="fixed rounded-[2px] outline-1 outline-dev-hit outline-dashed"
          style={{ left: p.left, top: p.top, width: p.width, height: p.height }}
        />
      )}
      <div
        className={`fixed rounded-[2px] outline-2 ${small ? 'outline-dev-bad' : 'outline-dev-hit'} outline-solid`}
        style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
      />
      <div
        data-part="Scan card"
        onClick={onClose}
        className="animate-pill-in pointer-events-auto fixed rounded-sheet bg-surface p-4 text-fg shadow-[var(--shadow-float)] ring-1 ring-line"
        style={{
          left: 'max(12px, env(safe-area-inset-left))',
          right: 'max(12px, env(safe-area-inset-right))',
          ...(scan.y > innerHeight / 2
            ? { top: 'calc(env(safe-area-inset-top) * 1.45 + 8px)' }
            : { bottom: 'calc(env(safe-area-inset-bottom) + 12px)' }),
        }}
      >
        <div className={`text-[17px] font-semibold ${scan.name ? '' : 'text-danger'}`}>{scan.name ?? 'Unnamed part'}</div>
        {scan.what && <div className="mt-0.5 text-[13px] text-muted">{scan.what}</div>}
        <dl className="mt-2.5 space-y-1 text-[13px] leading-snug">
          {rows.map(([k, v]) => (
            <div key={k} className="flex gap-3">
              <dt className="w-14 shrink-0 text-muted">{k}</dt>
              <dd className="min-w-0 break-words">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}

/** Main-thread frames (rAF): what a pinch and Spread's turns run on. Native scrolling and
 * momentum run on iOS's compositor and can be smooth while this dips, so read it during a pinch
 * or a turn. Safari's rAF is capped at 60 fps unless the 120 Hz setting is on. */
function FrameMeter({ side }: { side: 'left' | 'right' }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const c = canvas.current!;
    const dpr = devicePixelRatio || 1;
    const W = 96;
    const H = 22;
    c.width = W * dpr;
    c.height = H * dpr;
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue('--fg').trim();
    const slow = css.getPropertyValue('--dev-hit').trim();
    const bad = css.getPropertyValue('--dev-bad').trim();
    const times: number[] = [];
    const dts: number[] = [];
    let raf = 0;
    let last = performance.now();
    let shown = 0;
    const tick = (now: number) => {
      dts.push(now - last);
      if (dts.length > W) dts.shift();
      last = now;
      times.push(now);
      while (times.length && times[0] < now - 1000) times.shift();
      ctx.clearRect(0, 0, W, H);
      dts.forEach((dt, i) => {
        // one bar a frame, 50 ms full height: ink when on time, yellow past 20 ms, red past 34
        ctx.fillStyle = dt > 34 ? bad : dt > 20 ? slow : ink;
        const h = Math.max(1, Math.min(H, (dt / 50) * H));
        ctx.fillRect(W - dts.length + i, H - h, 1, h);
      });
      if (now - shown > 250) {
        shown = now;
        let worst = 0;
        for (let i = 1; i < times.length; i++) worst = Math.max(worst, times[i] - times[i - 1]);
        text.current!.textContent = `${times.length} fps · worst ${Math.round(worst)} ms`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      c.width = 0;
    };
  }, []);
  return (
    <div
      data-part="Frame meter"
      className={`absolute bottom-full mb-2 flex w-max flex-col gap-1 rounded-xl bg-surface px-2 py-1.5 text-[11px] text-fg tabular-nums shadow-[var(--shadow-float)] ring-1 ring-line ${
        side === 'right' ? 'right-0' : 'left-0'
      }`}
    >
      <span ref={text}>– fps</span>
      <canvas ref={canvas} style={{ width: 96, height: 22 }} />
    </div>
  );
}

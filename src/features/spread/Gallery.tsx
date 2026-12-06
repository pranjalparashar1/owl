/**
 * 2.7 Gallery (pranjal: "pinch out in Spread to view the book's pages like a museum gallery").
 * Pinching the page in Spread draws it back onto the table, and the book's pages hang on a wall:
 * framed, a plaque with each page number, a chapter's pages together under its title like a room's
 * wall text. Tap a page (or spread two fingers over it) and it comes forward to read; × goes back
 * to the page you were on.
 *
 * A PDF's pages are its own pictures (Spread's render worker, in the theme, as the scrub card
 * draws them); an EPUB's are its text set small. Only the pages near the screen are drawn, and
 * a page that scrolls far away lets its picture go, so a long book costs what a screen of it does.
 *
 * 2.7.1: the wall itself never moves in or out. Spread hangs it out of sight while the fingers
 * close (`shown` false), flies its own page into the frame and out of it, and fades the wall;
 * the wall only says where the frames are (`GalleryHandle`) and draws its pictures once the page
 * has landed (`live`).
 *
 * 2.7.2 (pranjal: the pages took half a second to come): the pages the wall opens on (`warm`) want
 * their pictures from the moment it's hung, so the worker draws them while the fingers close and
 * the page flies, and they're in their frames as the wall comes up. Spread keeps every picture it
 * draws (IndexedDB), so a book's wall opens from storage the next time.
 */
import { forwardRef, memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { CloseIcon } from '../../components/icons';
import { HapticSwitch } from '../../components/HapticSwitch';
import type { Block } from './extract';
import { Mover, HOME, scaledAbout } from './flight';
import { ROW_GAP, wallGrid } from './wall';

export interface GalleryProps {
  title: string;
  numPages: number;
  /** the page on show in Spread (its folio) */
  current: number;
  /** chapter starts (the outline's chapter level), each a room on the wall */
  rooms: Array<{ title: string; page: number }>;
  /** a frame's width / height */
  aspect: number;
  /** PDF: a page's picture (blob URL), drawn on demand; aborted when the page scrolls away */
  thumb?: (page: number, signal: AbortSignal) => Promise<string | null>;
  /** EPUB: a page's blocks, set small in the frame */
  blocks?: (page: number) => Block[] | null;
  /**
   * 2.7.1: false while it stands by under a pinch: hung and laid out, scrolled to the page, out of
   * sight and out of reach, so the page can fly straight into its frame when the fingers let go.
   */
  shown: boolean;
  /**
   * 2.7.4: hung ahead, while the reader rests on a page (not painted at all), so a pinch finds the
   * wall laid out and its pictures decoded: nothing is built while the fingers move.
   */
  rest?: boolean;
  /** pictures are drawn for the pages near the screen (watched once the page has landed) */
  live: boolean;
  /** 2.7.2: the pages the wall opens on: their pictures (or text) are wanted while it's hung */
  warm: ReadonlySet<number>;
  /** 2.7.2: the page in the middle of the screen (the worker draws the pictures nearest it first) */
  onCentre?: (page: number) => void;
  /** laid out and scrolled to the current page (once) */
  onReady: () => void;
  /** a page tapped, spread open under two fingers, or (×, Escape) the page you were on */
  onPick: (page: number) => void;
}

/** What Spread needs to fly its page into a frame and out of one. */
export interface GalleryHandle {
  readonly root: HTMLDivElement | null;
  /** page n's frame, if it's hung */
  frame(n: number): HTMLElement | null;
  /** resolves once page n's picture (or text) is in its frame, or after `ms` */
  drawn(n: number, ms: number): Promise<void>;
}

/** Spreading two fingers this much over a page takes you into it. */
const ENTER_RATIO = 1.25;
/** An EPUB page in the frame: this wide at the text's own size (gallery-mini in index.css), then shrunk. */
const MINI_W = 360;
const NONE: ReadonlySet<number> = new Set();

type Room = { title: string | null; pages: number[] };

// memo: Spread re-renders while it lays a picked page out under the wall; the wall needn't
const Gallery = memo(
  forwardRef<GalleryHandle, GalleryProps>(function Gallery(props, ref) {
    const { numPages, current, rooms: starts, aspect, thumb, blocks, shown, rest, live, onReady, onPick, onCentre } = props;
    const rootRef = useRef<HTMLDivElement>(null);
    const [near, setNear] = useState<ReadonlySet<number>>(() => new Set());
    // the pages it opens on, until the watch below has said which are near. 2.7.4: read from the
    // props each render, as a wall hung at rest is re-aimed when a pinch begins on another page
    const [nearKnown, setNearKnown] = useState(false);
    const warm = nearKnown ? NONE : props.warm;
    useFocusTrap(rootRef, shown);
    /** 2.7.5: the rail has the wall (a finger on it): no pictures are asked for until it lets go */
    const scrubbing = useRef(false);
    const flushNear = useRef<(() => void) | null>(null);

    const frameOf = (n: number) =>
      rootRef.current?.querySelector<HTMLElement>(`.gallery-piece[data-page="${n}"] .gallery-frame`) ?? null;
    useImperativeHandle(
      ref,
      () => ({
        get root() {
          return rootRef.current;
        },
        frame: frameOf,
        drawn: (n, ms) =>
          new Promise<void>((resolve) => {
            const f = frameOf(n);
            const img = f?.querySelector('img');
            if (!f || !thumb || (img?.complete && img.naturalWidth)) return resolve();
            const done = () => {
              window.clearTimeout(t);
              f.removeEventListener('gallery-drawn', done);
              resolve();
            };
            const t = window.setTimeout(done, ms);
            f.addEventListener('gallery-drawn', done);
          }),
      }),
      [thumb],
    );

    const rooms = useMemo<Room[]>(() => {
      const at = [...new Map(starts.filter((r) => r.page >= 1 && r.page <= numPages).map((r) => [r.page, r])).values()].sort(
        (a, b) => a.page - b.page,
      );
      const out: Room[] = [];
      const from = (n: number, to: number) => Array.from({ length: Math.max(0, to - n + 1) }, (_, i) => n + i);
      if (!at.length || at[0].page > 1) out.push({ title: null, pages: from(1, (at[0]?.page ?? numPages + 1) - 1) });
      at.forEach((r, i) =>
        out.push({ title: r.title.trim() || null, pages: from(r.page, (at[i + 1]?.page ?? numPages + 1) - 1) }),
      );
      return out.filter((r) => r.pages.length);
    }, [starts, numPages]);

    // an EPUB page's text is set at the page's own size and shrunk to the frame's width
    useEffect(() => {
      const root = rootRef.current;
      const frame = root?.querySelector<HTMLElement>('.gallery-frame');
      if (!root || !frame || !blocks) return;
      const ro = new ResizeObserver(() => root.style.setProperty('--mini-k', String(frame.clientWidth / MINI_W)));
      ro.observe(frame);
      return () => ro.disconnect();
    }, [blocks]);

    // ---- which frames are near the screen: those get their pictures (once live: nothing is watched
    // while the wall is hung or the page flies)
    useEffect(() => {
      const root = rootRef.current;
      if (!root || !live) return;
      const pending = new Map<number, boolean>();
      let raf = 0;
      const apply = () => {
        raf = 0;
        // 2.7.5: nothing is drawn while the rail flies the wall past; what's near is taken up
        // once the finger rests or lets go (`flushNear`)
        if (scrubbing.current && !forced) return;
        forced = false;
        const changes = [...pending];
        pending.clear();
        // a pure update (React may run it twice)
        setNear((old) => {
          const next = new Set(old);
          for (const [n, on] of changes) {
            if (on) next.add(n);
            else next.delete(n);
          }
          return next;
        });
        // 2.7.2: near takes over from the opening pages in the same render (theirs stay put)
        setNearKnown(true);
        const x = root.clientWidth / 2;
        const y = root.clientHeight / 2;
        const mid = document.elementFromPoint(x, y)?.closest<HTMLElement>('.gallery-piece') ?? nearestPiece(root, x, y);
        if (mid) onCentre?.(Number(mid.dataset.page));
      };
      let forced = false;
      flushNear.current = () => {
        forced = true;
        if (pending.size && !raf) raf = requestAnimationFrame(apply);
      };
      const io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) pending.set(Number((e.target as HTMLElement).dataset.page), e.isIntersecting);
          if (raf) return;
          raf = requestAnimationFrame(apply);
        },
        // a screen above and below is drawn ahead, so a flick lands on pictures
        { root, rootMargin: '100% 0px' },
      );
      for (const el of root.querySelectorAll<HTMLElement>('.gallery-piece')) io.observe(el);
      return () => {
        flushNear.current = null;
        io.disconnect();
        cancelAnimationFrame(raf);
      };
    }, [rooms, live, onCentre]);

    // 2.7.1: a piece off screen isn't laid out or drawn (content-visibility in index.css), so it needs
    // its height: the grid's own sums (wall.ts)
    useLayoutEffect(() => {
      const root = rootRef.current;
      const wall = root?.querySelector<HTMLElement>('.gallery-wall');
      if (!root || !wall) return;
      const fit = () => {
        const cs = getComputedStyle(wall);
        const w = window.innerWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        root.style.setProperty('--piece-h', `${wallGrid(w, aspect).pieceH.toFixed(2)}px`);
      };
      fit();
      window.addEventListener('resize', fit);
      return () => window.removeEventListener('resize', fit);
    }, [aspect]);

    // ---- hung: the page you were on in the middle of the screen, where the page will land.
    // 2.7.4: again whenever a wall hung at rest is taken up by a pinch (or the page has changed)
    useLayoutEffect(() => {
      const root = rootRef.current;
      const piece = root?.querySelector<HTMLElement>(`.gallery-piece[data-page="${current}"]`);
      if (root && piece) root.scrollTop = Math.max(0, piece.offsetTop - (root.clientHeight - piece.offsetHeight) / 2);
      onReady();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [current, rest]);

    // Escape goes back to the page you were on
    useEffect(() => {
      if (!shown) return;
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onPick(current);
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [shown, onPick, current]);

    // ---- two fingers spread over a page take you into it; the wall follows them until then (on the
    // GPU: the gallery is one layer, scaled about the fingers)
    useEffect(() => {
      const root = rootRef.current;
      if (!root || !shown) return;
      const mover = new Mover(root);
      let p: { d0: number; x: number; y: number; k: number } | null = null;
      let raf = 0;
      const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
      const start = (e: TouchEvent) => {
        if (e.touches.length !== 2) return;
        const x = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        p = { d0: Math.max(30, dist(e.touches)), x, y, k: 1 };
      };
      const move = (e: TouchEvent) => {
        if (!p || e.touches.length < 2) return;
        p.k = dist(e.touches) / p.d0;
        if (raf) return;
        raf = requestAnimationFrame((t) => {
          raf = 0;
          // only toward the page: pinching closed here does nothing
          if (p) mover.step(scaledAbout(p.x, p.y, Math.min(1.6, Math.max(1, p.k))), t);
        });
      };
      const end = (e: TouchEvent) => {
        if (!p || e.touches.length >= 2) return;
        const { k, x, y } = p;
        p = null;
        cancelAnimationFrame(raf);
        raf = 0;
        if (k >= ENTER_RATIO) {
          const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('.gallery-piece') ?? nearestPiece(root, x, y);
          // the wall stays where the fingers left it while the page comes forward
          if (hit) return onPick(Number(hit.dataset.page));
        }
        if (mover.box !== HOME) void mover.to(HOME, 280).then(() => p || mover.clear());
      };
      // WebKit's own page zoom: touch-action keeps it off; its gesture events make sure
      const noZoom = (e: Event) => e.preventDefault();
      root.addEventListener('touchstart', start, { passive: true });
      root.addEventListener('touchmove', move, { passive: true });
      root.addEventListener('touchend', end, { passive: true });
      root.addEventListener('touchcancel', end, { passive: true });
      root.addEventListener('gesturestart', noZoom);
      return () => {
        root.removeEventListener('touchstart', start);
        root.removeEventListener('touchmove', move);
        root.removeEventListener('touchend', end);
        root.removeEventListener('touchcancel', end);
        root.removeEventListener('gesturestart', noZoom);
        cancelAnimationFrame(raf);
      };
    }, [shown, onPick]);

    return (
      <div
        ref={rootRef}
        className="gallery no-scrollbar"
        role="dialog"
        aria-modal="true"
        aria-label={`Gallery, ${props.title}`}
        data-standby={shown ? undefined : rest ? 'rest' : ''}
        inert={!shown}
        aria-hidden={shown ? undefined : true}
        style={{ '--frame-aspect': aspect } as React.CSSProperties}
      >
        <header className="gallery-head">
          <h2 className="min-w-0 flex-1 truncate font-serif text-[19px] font-semibold tracking-tight">{props.title}</h2>
          <button
            data-part="Gallery close"
            onClick={() => onPick(current)}
            className="flex h-11 w-11 shrink-0 items-center justify-center"
            aria-label={`Back to page ${current}`}
          >
            <span className="gallery-x rounded-full p-2">
              <CloseIcon size={16} />
            </span>
          </button>
          {numPages > 1 && (
            <Rail
              rootRef={rootRef}
              rooms={rooms}
              title={props.title}
              aspect={aspect}
              live={shown && live}
              scrubbing={scrubbing}
              flushNear={flushNear}
            />
          )}
        </header>
        <div className="gallery-wall">
          {rooms.map((room) => (
            <section key={room.pages[0]} className="gallery-room" aria-label={room.title ?? undefined}>
              {room.title && <h3 className="gallery-room-title">{room.title}</h3>}
              <div className="gallery-hang">
                {room.pages.map((n) => (
                  <Piece
                    key={n}
                    n={n}
                    // the pages it opens on from the start; once the page has landed, near the screen
                    // (and the page you were on wherever it is)
                    want={warm.has(n) || (live && (n === current || near.has(n)))}
                    current={n === current}
                    thumb={thumb}
                    blocks={blocks}
                    onPick={onPick}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    );
  }),
);
export default Gallery;

function nearestPiece(root: HTMLElement, x: number, y: number) {
  let best: HTMLElement | null = null;
  let d = Infinity;
  for (const el of root.querySelectorAll<HTMLElement>('.gallery-piece')) {
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > root.clientHeight) continue;
    const dd = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
    if (dd < d) [best, d] = [el, dd];
  }
  return best;
}

/** One framed page and its plaque. */
const Piece = memo(function Piece(props: {
  n: number;
  want: boolean;
  current: boolean;
  thumb?: GalleryProps['thumb'];
  blocks?: GalleryProps['blocks'];
  onPick: (n: number) => void;
}) {
  const { n, want, current, thumb, blocks, onPick } = props;
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!want || !thumb) return;
    const ac = new AbortController();
    void thumb(n, ac.signal).then((u) => {
      if (!ac.signal.aborted && u) setSrc(u);
    });
    return () => ac.abort();
  }, [want, n, thumb]);
  return (
    <button
      data-part="Gallery page"
      data-page={n}
      className="gallery-piece no-callout"
      aria-current={current ? 'page' : undefined}
      aria-label={`Page ${n}`}
      onClick={() => onPick(n)}
    >
      <span className="gallery-frame">
        {/* a picture far off screen is let go, so only a few screens of them are ever decoded */}
        {want && src && (
          <img
            src={src}
            alt=""
            draggable={false}
            decoding="async"
            // 2.7.1: decoded before Spread's page hands over to it
            onLoad={(e) => {
              const img = e.currentTarget;
              void img
                .decode()
                .catch(() => undefined)
                .then(() => img.parentElement?.dispatchEvent(new Event('gallery-drawn')));
            }}
          />
        )}
        {want && blocks && <Mini blocks={blocks(n)} />}
      </span>
      <span className="gallery-plaque">{n}</span>
    </button>
  );
});

/** An EPUB page's text, set as on the page and shrunk into the frame. */
function Mini({ blocks }: { blocks: Block[] | null }) {
  if (!blocks) return null;
  return (
    <span className="gallery-mini" aria-hidden>
      {blocks.slice(0, 24).map((b, i) =>
        b.k === 'fig' ? (
          <span key={i} className="gallery-mini-fig" />
        ) : (
          <span key={i} className={b.k === 'h' ? 'gallery-mini-h' : b.center ? 'gallery-mini-c' : undefined}>
            {b.runs.map((r) => r.t).join('')}
          </span>
        ),
      )}
    </span>
  );
}

/** The rail's thumb (px): it runs from the rail's top to its foot less this. */
const KNOB = 36;
/** 2.2.6's riffle gaps: one flip at most every 45 ms, and a tick older than 140 ms is let go. */
const TICK_GAP_MS = 45;
const TICK_STALE_MS = 140;
/** The grip's steering (SpreadReader 2.2.8): the switch is kept this far off the finger. */
const FAR = 400;
const HX_W = 80;
const HX_H = 40;
/** The rail shows this long after the wall stops. */
const LINGER_MS = 1400;
/** A finger resting this long on the rail lets the pictures where it stopped come in. */
const REST_MS = 140;

type Laid = { top: number; hang: number; first: number; last: number; title: string | null };

/**
 * 2.7.5 Chapter scrub. A rail down the right edge, shown while the wall scrolls (as Photos' is),
 * marked where each chapter starts. Drag it and the wall follows the thumb: a card beside the
 * finger names the chapter and the page in the middle of the screen, and each chapter passed
 * ticks (a real iOS switch under the finger, steered like the Folio grip's, Learnings 45 and 58).
 *
 * Nothing is laid out or drawn while it moves: the rooms are measured when the finger lands (the
 * wall is at rest then), the wall's `scrollTop` is written once a frame, pictures wait for the
 * finger to rest or let go (`scrubbing`, `REST_MS`), and the thumb follows the scroll on the compositor
 * (`animation-timeline: scroll()`, index.css).
 */
function Rail(props: {
  rootRef: React.RefObject<HTMLDivElement | null>;
  rooms: Room[];
  title: string;
  aspect: number;
  live: boolean;
  scrubbing: React.RefObject<boolean>;
  flushNear: React.RefObject<(() => void) | null>;
}) {
  const { rootRef, rooms, title, aspect, live, scrubbing, flushNear } = props;
  const railRef = useRef<HTMLDivElement>(null);
  const [marks, setMarks] = useState<number[]>([]);

  // where each chapter starts on the rail (its first row reaching the middle of the screen, where
  // the card reads its page): measured once the page has landed, the wall at rest
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !live || rooms.length < 2) return;
    const measure = () => {
      const max = root.scrollHeight - root.clientHeight;
      if (max <= 0) return setMarks([]);
      const secs = root.querySelectorAll<HTMLElement>('.gallery-room');
      setMarks([...secs].slice(1).map((s) => Math.min(1, Math.max(0, (s.offsetTop - root.clientHeight / 2) / max))));
    };
    const raf = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
    };
  }, [rootRef, rooms, live]);

  useEffect(() => {
    const root = rootRef.current;
    const rail = railRef.current;
    if (!root || !rail || !live) return;
    const card = rail.querySelector<HTMLElement>('.gallery-card')!;
    const cardT = card.querySelector<HTMLElement>('.gallery-card-t')!;
    const cardN = card.querySelector<HTMLElement>('.gallery-card-n')!;
    const hx = rail.querySelector<HTMLInputElement>('.hx');
    const thumbTrack = rail.querySelector<HTMLElement>('.gallery-rail-track')!;
    const timeline = CSS.supports?.('animation-timeline: scroll()') ?? false;

    // ---- shown while the wall scrolls, and a moment after
    let linger = 0;
    let fallbackRaf = 0;
    const show = () => {
      if (!('on' in rail.dataset)) rail.dataset.on = '';
      window.clearTimeout(linger);
      linger = window.setTimeout(() => !scrubbing.current && delete rail.dataset.on, LINGER_MS);
      // no scroll timeline (Safari before 26): the thumb follows in script, one write a frame
      if (!timeline && !fallbackRaf)
        fallbackRaf = requestAnimationFrame(() => {
          fallbackRaf = 0;
          const max = root.scrollHeight - root.clientHeight;
          thumbTrack.style.transform = `translateY(${max > 0 ? (root.scrollTop / max) * 100 : 0}%)`;
        });
    };
    root.addEventListener('scroll', show, { passive: true });

    // ---- the scrub
    let s: {
      laid: Laid[];
      cols: number;
      pitch: number;
      top: number;
      h: number;
      grab: number;
      max: number;
      room: number;
      page: number;
      y: number;
      moved: boolean;
    } | null = null;
    let raf = 0;
    let on = false; // the switch as WebKit sees it
    let tickWanted = 0;
    let lastFlip = 0;
    let rest = 0;

    const at = (y: number) => {
      if (!s) return { room: 0, page: 1 };
      let i = 0;
      for (let j = 0; j < s.laid.length; j++) if (s.laid[j].top <= y) i = j;
      const r = s.laid[i];
      const row = Math.max(0, Math.floor((y - r.hang) / s.pitch));
      return { room: i, page: Math.min(r.last, r.first + row * s.cols + Math.floor(s.cols / 2)) };
    };
    const frame = () => {
      raf = 0;
      if (!s) return;
      const frac = Math.min(1, Math.max(0, (s.y - s.top - s.grab) / Math.max(1, s.h - KNOB)));
      const top = Math.round(frac * s.max);
      root.scrollTop = top;
      const { room, page } = at(top + root.clientHeight / 2);
      if (room !== s.room) tickWanted = performance.now();
      if (room !== s.room || page !== s.page || !cardN.textContent) {
        s.room = room;
        s.page = page;
        cardT.textContent = s.laid[room]?.title ?? title;
        cardN.textContent = `p. ${page}`;
      }
      card.style.transform = `translate3d(0, ${Math.min(s.h - 24, Math.max(24, s.y - s.top)).toFixed(1)}px, 0)`;
    };
    const steer = (x: number, y: number) => {
      if (!hx) return;
      const now = performance.now();
      if (tickWanted && now - tickWanted > TICK_STALE_MS) tickWanted = 0;
      if (tickWanted && now - lastFlip >= TICK_GAP_MS) {
        tickWanted = 0;
        lastFlip = now;
        on = !on;
      }
      const g = rail.getBoundingClientRect();
      const left = x - g.left + (on ? -FAR - HX_W : FAR);
      Object.assign(hx.style, {
        inset: 'auto',
        left: `${left}px`,
        top: `${y - g.top - HX_H / 2}px`,
        width: `${HX_W}px`,
        height: `${HX_H}px`,
      });
      void hx.offsetLeft; // laid out before WebKit reads the switch's box for this move
    };

    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || e.touches.length > 1 || !('on' in rail.dataset)) return;
      // the wall is still: measured here, never while it moves
      const r = rail.getBoundingClientRect();
      const wall = root.querySelector<HTMLElement>('.gallery-wall');
      const cs = wall && getComputedStyle(wall);
      const w = window.innerWidth - (cs ? parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) : 40);
      const grid = wallGrid(w, aspect);
      const secs = root.querySelectorAll<HTMLElement>('.gallery-room');
      const laid = rooms.map((room, i) => {
        const sec = secs[i];
        const hang = sec?.querySelector<HTMLElement>('.gallery-hang');
        return {
          top: sec?.offsetTop ?? 0,
          hang: hang?.offsetTop ?? sec?.offsetTop ?? 0,
          first: room.pages[0],
          last: room.pages[room.pages.length - 1],
          title: room.title,
        };
      });
      const max = Math.max(0, root.scrollHeight - root.clientHeight);
      const knobAt = r.top + (max ? root.scrollTop / max : 0) * (r.height - KNOB);
      // on the thumb it's held where it was taken; elsewhere on the rail the thumb jumps there
      const grab = t.clientY >= knobAt - 10 && t.clientY <= knobAt + KNOB + 10 ? t.clientY - knobAt : KNOB / 2;
      s = {
        laid,
        cols: grid.cols,
        pitch: grid.pieceH + ROW_GAP,
        top: r.top,
        h: r.height,
        grab,
        max,
        room: -1,
        page: 0,
        y: t.clientY,
        moved: false,
      };
      scrubbing.current = true;
      if (hx) {
        hx.disabled = false;
        on = hx.checked;
      }
      tickWanted = 0;
      cardN.textContent = '';
      rail.dataset.held = '';
      window.clearTimeout(linger);
      frame();
      // the first chapter it lands in isn't a crossing
      tickWanted = 0;
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!s || !t) return;
      s.y = t.clientY;
      s.moved = true;
      window.clearTimeout(rest);
      rest = window.setTimeout(() => flushNear.current?.(), REST_MS);
      steer(t.clientX, t.clientY);
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const up = () => {
      if (!s) return;
      const moved = s.moved;
      s = null;
      window.clearTimeout(rest);
      cancelAnimationFrame(raf);
      raf = 0;
      // a drag leaves the switch wherever it was steered: WebKit would click it (and tick) as the
      // finger lifts, so it's off for this lift. A tap clicks it: the jump ticks.
      if (hx) {
        hx.removeAttribute('style');
        if (moved) {
          hx.disabled = true;
          window.setTimeout(() => (hx.disabled = false), 60);
        }
      }
      delete rail.dataset.held;
      scrubbing.current = false;
      flushNear.current?.();
      show();
    };
    rail.addEventListener('touchstart', down, { passive: true });
    rail.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('touchend', up, { passive: true });
    window.addEventListener('touchcancel', up, { passive: true });
    return () => {
      root.removeEventListener('scroll', show);
      rail.removeEventListener('touchstart', down);
      rail.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', up);
      window.removeEventListener('touchcancel', up);
      window.clearTimeout(linger);
      window.clearTimeout(rest);
      cancelAnimationFrame(raf);
      cancelAnimationFrame(fallbackRaf);
      if (s) scrubbing.current = false;
      delete rail.dataset.on;
      delete rail.dataset.held;
    };
  }, [rootRef, rooms, title, aspect, live, scrubbing, flushNear]);

  return (
    <div ref={railRef} data-part="Chapter scrub" className="gallery-rail" aria-hidden>
      <div className="gallery-rail-line">
        {marks.map((m, i) => (
          <i key={i} className="gallery-rail-mark" style={{ '--at': m } as React.CSSProperties} />
        ))}
      </div>
      <div className="gallery-rail-track">
        <i className="gallery-rail-knob" />
      </div>
      <div className="gallery-card">
        <div className="gallery-card-t" />
        <div className="gallery-card-n" />
      </div>
      <HapticSwitch />
    </div>
  );
}

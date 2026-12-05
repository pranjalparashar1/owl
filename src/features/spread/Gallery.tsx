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
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { prefersReducedMotion, useFocusTrap } from '../../hooks/useFocusTrap';
import { CloseIcon } from '../../components/icons';
import type { Block } from './extract';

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
  /** Called on the tap: Spread lays the page out while it comes forward. */
  onPick: (page: number) => void;
  /** The gallery has gone (after its exit). */
  onClosed: () => void;
}

/** The wall's draw back as it appears, and a page's come-forward as it's picked. */
const IN_MS = 380;
const OUT_MS = 420;
/** Spreading two fingers this much over a page takes you into it. */
const ENTER_RATIO = 1.25;
/** An EPUB page in the frame: this wide at the text's own size (gallery-mini in index.css), then shrunk. */
const MINI_W = 360;

type Room = { title: string | null; pages: number[] };

export default function Gallery(props: GalleryProps) {
  const { numPages, current, rooms: starts, aspect, thumb, blocks, onPick, onClosed } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const wallRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState<ReadonlySet<number>>(() => new Set());
  const leaving = useRef(false);
  useFocusTrap(rootRef, true);

  const rooms = useMemo<Room[]>(() => {
    const at = [...new Map(starts.filter((r) => r.page >= 1 && r.page <= numPages).map((r) => [r.page, r])).values()].sort(
      (a, b) => a.page - b.page,
    );
    const out: Room[] = [];
    const from = (n: number, to: number) => Array.from({ length: Math.max(0, to - n + 1) }, (_, i) => n + i);
    if (!at.length || at[0].page > 1) out.push({ title: null, pages: from(1, (at[0]?.page ?? numPages + 1) - 1) });
    at.forEach((r, i) => out.push({ title: r.title.trim() || null, pages: from(r.page, (at[i + 1]?.page ?? numPages + 1) - 1) }));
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

  // ---- which frames are near the screen: those get their pictures
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const pending = new Map<number, boolean>();
    let raf = 0;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) pending.set(Number((e.target as HTMLElement).dataset.page), e.isIntersecting);
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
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
        });
      },
      // a screen above and below is drawn ahead, so a flick lands on pictures
      { root, rootMargin: '100% 0px' },
    );
    for (const el of root.querySelectorAll<HTMLElement>('.gallery-piece')) io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [rooms]);

  // ---- in: the page you were on is in the middle, and the wall draws back from it
  useLayoutEffect(() => {
    const root = rootRef.current;
    const wall = wallRef.current;
    const piece = root?.querySelector<HTMLElement>(`.gallery-piece[data-page="${current}"]`);
    if (!root || !wall) return;
    if (piece) root.scrollTop = Math.max(0, piece.offsetTop - (root.clientHeight - piece.offsetHeight) / 2);
    if (prefersReducedMotion()) {
      root.dataset.shown = '';
      return;
    }
    const r = piece?.getBoundingClientRect();
    const w = wall.getBoundingClientRect();
    if (r) wall.style.transformOrigin = `${r.left + r.width / 2 - w.left}px ${r.top + r.height / 2 - w.top}px`;
    wall.style.transform = 'scale(1.14)';
    void wall.offsetWidth;
    const raf = requestAnimationFrame(() => {
      wall.style.transition = `transform ${IN_MS}ms var(--ease-ios)`;
      wall.style.transform = '';
      root.dataset.shown = '';
    });
    return () => cancelAnimationFrame(raf);
    // once, on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Out: the page comes forward until it fills the screen while the wall fades, then Spread shows it. */
  const leave = useCallback(
    (page: number) => {
      if (leaving.current) return;
      leaving.current = true;
      const root = rootRef.current;
      const wall = wallRef.current;
      if (page !== current) onPick(page);
      if (!root || !wall || prefersReducedMotion()) return onClosed();
      const frame = root.querySelector<HTMLElement>(`.gallery-piece[data-page="${page}"] .gallery-frame`);
      const r = frame?.getBoundingClientRect();
      const vw = root.clientWidth;
      const vh = root.clientHeight;
      const onScreen = r && r.bottom > 0 && r.top < vh;
      if (r && onScreen) {
        const w = wall.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const s = Math.max(vw / r.width, vh / r.height);
        wall.style.transition = 'none';
        wall.style.transformOrigin = `${cx - w.left}px ${cy - w.top}px`;
        void wall.offsetWidth;
        wall.style.transition = `transform ${OUT_MS}ms var(--ease-ios)`;
        wall.style.transform = `translate3d(${vw / 2 - cx}px, ${vh / 2 - cy}px, 0) scale(${s})`;
        root.dataset.picked = String(page);
      }
      delete root.dataset.shown;
      root.dataset.leaving = '';
      window.setTimeout(onClosed, OUT_MS);
    },
    [current, onPick, onClosed],
  );

  // Escape goes back to the page you were on
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && leave(current);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [leave, current]);

  // ---- two fingers spread over a page take you into it; the wall follows them until then
  useEffect(() => {
    const root = rootRef.current;
    const wall = wallRef.current;
    if (!root || !wall) return;
    let p: { d0: number; x: number; y: number; k: number } | null = null;
    let raf = 0;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2 || leaving.current) return;
      const x = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const w = wall.getBoundingClientRect();
      p = { d0: Math.max(30, dist(e.touches)), x, y, k: 1 };
      wall.style.transition = 'none';
      wall.style.transformOrigin = `${x - w.left}px ${y - w.top}px`;
    };
    const move = (e: TouchEvent) => {
      if (!p || e.touches.length < 2) return;
      p.k = dist(e.touches) / p.d0;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        // only toward the page: pinching closed here does nothing
        if (p) wall.style.transform = `scale(${Math.min(1.6, Math.max(1, p.k)).toFixed(4)})`;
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
        if (hit) return leave(Number(hit.dataset.page));
      }
      wall.style.transition = `transform 280ms var(--ease-ios)`;
      wall.style.transform = '';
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
  }, [leave]);

  return (
    <div
      ref={rootRef}
      className="gallery no-scrollbar"
      role="dialog"
      aria-modal="true"
      aria-label={`Gallery, ${props.title}`}
      style={{ '--frame-aspect': aspect } as React.CSSProperties}
    >
      <header className="gallery-head">
        <h2 className="min-w-0 flex-1 truncate font-serif text-[19px] font-semibold tracking-tight">{props.title}</h2>
        <button
          data-part="Gallery close"
          onClick={() => leave(current)}
          className="flex h-11 w-11 shrink-0 items-center justify-center"
          aria-label={`Back to page ${current}`}
        >
          <span className="rounded-full bg-fill p-2">
            <CloseIcon size={16} />
          </span>
        </button>
      </header>
      <div ref={wallRef} className="gallery-wall">
        {rooms.map((room) => (
          <section key={room.pages[0]} className="gallery-room" aria-label={room.title ?? undefined}>
            {room.title && <h3 className="gallery-room-title">{room.title}</h3>}
            <div className="gallery-hang">
              {room.pages.map((n) => (
                <Piece key={n} n={n} near={near.has(n)} current={n === current} thumb={thumb} blocks={blocks} onPick={leave} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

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
  near: boolean;
  current: boolean;
  thumb?: GalleryProps['thumb'];
  blocks?: GalleryProps['blocks'];
  onPick: (n: number) => void;
}) {
  const { n, near, current, thumb, blocks, onPick } = props;
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!near || !thumb) return;
    const ac = new AbortController();
    void thumb(n, ac.signal).then((u) => {
      if (!ac.signal.aborted && u) setSrc(u);
    });
    return () => ac.abort();
  }, [near, n, thumb]);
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
        {near && src && <img src={src} alt="" draggable={false} decoding="async" />}
        {near && blocks && <Mini blocks={blocks(n)} />}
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

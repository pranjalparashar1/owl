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
 * 2.7.6 (pranjal: less blank wall, a scroll bar, chapters in place of the title): tighter gaps
 * and wider frames. 2.7.6.1 (pranjal: one grid through the book made chapters hard to tell
 * apart): each chapter is a room under its title again, but rooms shorter than a row share one
 * (`shelves`), each under its own title, so Cover, Contents and Dedication don't each leave a row
 * of empty wall. The head's title is the chapter on screen, and tapping it drops the reader's chapter
 * menu: a pick glides the wall to that chapter and stays in the gallery. A slim iOS scroll
 * indicator shows while the wall moves, and can be held and dragged through the book.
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
import { prefersReducedMotion, useFocusTrap } from '../../hooks/useFocusTrap';
import { CloseIcon, ChevronDown } from '../../components/icons';
import ChapterMenu from '../../components/ChapterMenu';
import type { OutlineItem } from '../../components/readerTypes';
import { chapterLabel, chapterLevel } from '../../lib/chapters';
import type { Block } from './extract';
import { Mover, HOME, scaledAbout } from './flight';
import { wallGrid } from './wall';

type Room = { title: string | null; pages: number[] };

export interface GalleryProps {
  title: string;
  numPages: number;
  /** the page on show in Spread (its folio) */
  current: number;
  /** 2.7.6: the book's outline, as the reader's chapter menu lists it */
  chapters: OutlineItem[];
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

/** 2.7.6: the scroll indicator: how long it stays after the wall stops, and its shortest thumb */
const BAR_LINGER = 1200;
const BAR_MIN = 40;

// memo: Spread re-renders while it lays a picked page out under the wall; the wall needn't
const Gallery = memo(
  forwardRef<GalleryHandle, GalleryProps>(function Gallery(props, ref) {
    const { numPages, current, chapters, aspect, thumb, blocks, shown, rest, live, onReady, onPick, onCentre } = props;
    const rootRef = useRef<HTMLDivElement>(null);
    const headRef = useRef<HTMLElement>(null);
    const barRef = useRef<HTMLDivElement>(null);
    // 2.7.6: the page on screen (the last of the top row), for the head's chapter; the menu
    const [at, setAt] = useState(current);
    const [menu, setMenu] = useState(false);
    // after a pick, the head names the picked chapter until a finger moves the wall
    const picked = useRef(false);
    const [near, setNear] = useState<ReadonlySet<number>>(() => new Set());
    // the pages it opens on, until the watch below has said which are near. 2.7.4: read from the
    // props each render, as a wall hung at rest is re-aimed when a pinch begins on another page
    const [nearKnown, setNearKnown] = useState(false);
    const warm = nearKnown ? NONE : props.warm;
    useFocusTrap(rootRef, shown);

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

    // the wall's columns (wall.ts, as the CSS lays them: `--cols`)
    const [cols, setCols] = useState(3);
    const rooms = useMemo<Room[]>(() => {
      const starts = chapterLevel(chapters);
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
    }, [chapters, numPages]);
    // 2.7.6.1: rooms shorter than a row hang side by side while they fit in one, each under its own
    // title; a room of a row or more has the wall's width to itself
    const shelves = useMemo(() => {
      const out: Room[][] = [];
      let row: Room[] = [];
      let used = 0;
      for (const r of rooms) {
        const n = r.pages.length;
        if (n < cols && used + n <= cols) {
          row.push(r);
          used += n;
          continue;
        }
        if (row.length) out.push(row);
        row = n < cols ? [r] : [];
        used = n < cols ? n : 0;
        if (n >= cols) out.push([r]);
      }
      if (row.length) out.push(row);
      return out;
    }, [rooms, cols]);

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
            // 2.7.2: near takes over from the opening pages in the same render (theirs stay put)
            setNearKnown(true);
            const x = root.clientWidth / 2;
            const y = root.clientHeight / 2;
            const mid = document.elementFromPoint(x, y)?.closest<HTMLElement>('.gallery-piece') ?? nearestPiece(root, x, y);
            if (mid) onCentre?.(Number(mid.dataset.page));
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
    }, [shelves, live, onCentre]);

    // 2.7.1: a piece off screen isn't laid out or drawn (content-visibility in index.css), so it needs
    // its height: the grid's own sums (wall.ts)
    useLayoutEffect(() => {
      const root = rootRef.current;
      const wall = root?.querySelector<HTMLElement>('.gallery-wall');
      if (!root || !wall) return;
      const fit = () => {
        const cs = getComputedStyle(wall);
        const w = window.innerWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const g = wallGrid(w, aspect);
        root.style.setProperty('--piece-h', `${g.pieceH.toFixed(2)}px`);
        root.style.setProperty('--cols', String(g.cols));
        setCols(g.cols);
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
      // with the chapter menu down, Escape closes the menu (its own key), not the gallery
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !menu && onPick(current);
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [shown, onPick, current, menu]);

    // ---- 2.7.6: the head's chapter and the scroll indicator follow the wall (one read a frame)
    useEffect(() => {
      const root = rootRef.current;
      const head = headRef.current;
      const bar = barRef.current;
      if (!root || !head || !bar || !shown) return;
      const thumbEl = bar.firstElementChild as HTMLElement;
      let raf = 0;
      let hide = 0;
      let trackH = 0;
      let thumbH = BAR_MIN;
      const size = () => {
        trackH = bar.clientHeight;
        const k = root.clientHeight / Math.max(1, root.scrollHeight);
        thumbH = Math.min(trackH, Math.max(BAR_MIN, trackH * k));
        thumbEl.style.height = `${thumbH}px`;
      };
      const place = () => {
        const max = root.scrollHeight - root.clientHeight;
        const f = max > 0 ? Math.min(1, Math.max(0, root.scrollTop / max)) : 0;
        thumbEl.style.transform = `translate3d(0, ${(f * (trackH - thumbH)).toFixed(1)}px, 0)`;
        if (picked.current) return;
        // the top row's last page: a chapter that starts in that row is the one on screen
        const y = head.getBoundingClientRect().bottom + 24;
        const r = root.getBoundingClientRect();
        let n = 0;
        for (const x of [r.right - 40, r.right - 70, r.left + r.width / 2]) {
          const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('.gallery-piece');
          if (el) {
            n = Number(el.dataset.page);
            break;
          }
        }
        if (n) setAt(n);
      };
      const show = (ms = BAR_LINGER) => {
        bar.dataset.on = '';
        window.clearTimeout(hide);
        hide = window.setTimeout(() => {
          if (bar.dataset.held === undefined) delete bar.dataset.on;
        }, ms);
      };
      const onScroll = () => {
        if (!bar.dataset.held) show();
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          place();
        });
      };
      // a finger on the wall hands the head back to what's on screen
      const onTouch = (e: TouchEvent) => {
        if (!(e.target as HTMLElement).closest?.('.chapter-menu')) picked.current = false;
      };
      size();
      place();
      // shown as the wall opens, so it's found, then it fades like iOS's
      show(BAR_LINGER + 600);
      const ro = new ResizeObserver(() => {
        size();
        place();
      });
      ro.observe(root);
      ro.observe(root.querySelector('.gallery-wall')!);
      root.addEventListener('scroll', onScroll, { passive: true });
      root.addEventListener('touchstart', onTouch, { passive: true });
      return () => {
        ro.disconnect();
        root.removeEventListener('scroll', onScroll);
        root.removeEventListener('touchstart', onTouch);
        cancelAnimationFrame(raf);
        window.clearTimeout(hide);
        delete bar.dataset.on;
      };
    }, [shown]);

    // held, the indicator drags the wall through the book (top of its track = the first page)
    const grabBar = (e: React.PointerEvent<HTMLDivElement>) => {
      const root = rootRef.current;
      const bar = barRef.current;
      if (!root || !bar || bar.dataset.on === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      picked.current = false;
      bar.dataset.held = '';
      const thumbEl = bar.firstElementChild as HTMLElement;
      const track = bar.getBoundingClientRect();
      const thumbH = thumbEl.offsetHeight;
      const t0 = thumbEl.getBoundingClientRect().top;
      const grip = Math.min(thumbH, Math.max(0, e.clientY - t0));
      const move = (ev: PointerEvent) => {
        const f = (ev.clientY - grip - track.top) / Math.max(1, track.height - thumbH);
        root.scrollTop = Math.min(1, Math.max(0, f)) * (root.scrollHeight - root.clientHeight);
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        delete bar.dataset.held;
        // let it fade as after a scroll
        root.dispatchEvent(new Event('scroll'));
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };

    // a chapter picked from the menu: the wall glides there (a long way is crossed at once, then the
    // last screen glides, so the pictures between are never asked for)
    const goTo = (page: number) => {
      setMenu(false);
      const root = rootRef.current;
      const piece = root?.querySelector<HTMLElement>(`.gallery-piece[data-page="${page}"]`);
      const first = root?.querySelector<HTMLElement>('.gallery-shelf');
      if (!root || !piece || !first) return;
      picked.current = true;
      setAt(page);
      // a chapter's first page: its room's title comes to the top (its whole shelf, if it shares one)
      const room = piece.closest<HTMLElement>('.gallery-room');
      const el = room && Number(room.dataset.first) === page ? room.closest<HTMLElement>('.gallery-shelf')! : piece;
      const max = root.scrollHeight - root.clientHeight;
      const y = el.getBoundingClientRect().top - first.getBoundingClientRect().top;
      const to = Math.min(max, Math.max(0, y));
      const gap = to - root.scrollTop;
      const far = root.clientHeight * 1.5;
      if (Math.abs(gap) > far) root.scrollTop = to - Math.sign(gap) * root.clientHeight * 0.75;
      root.scrollTo({ top: to, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    };
    const label = chapterLabel(chapters, at) ?? props.title;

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
        <header ref={headRef} className="gallery-head">
          {chapters.length ? (
            <button
              data-part="Gallery title"
              onClick={() => setMenu((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={menu}
              aria-label={`${label}. Chapters`}
              className="-ml-1 flex min-w-0 items-center gap-1.5 rounded-full py-1.5 pl-1 pr-2 active:opacity-50"
            >
              <h2 className="min-w-0 truncate font-serif text-[19px] font-semibold tracking-tight">{label}</h2>
              <ChevronDown
                size={14}
                className="shrink-0 opacity-50"
                style={{ transform: menu ? 'rotate(180deg)' : 'none', transition: 'transform 300ms var(--ease-ios)' }}
              />
            </button>
          ) : (
            <h2 className="min-w-0 truncate font-serif text-[19px] font-semibold tracking-tight">{props.title}</h2>
          )}
          <span className="flex-1" />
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
          {/* 2.7.6: iOS's scroll indicator, on the right edge below the head; hold it to drag */}
          <div ref={barRef} className="gallery-bar" aria-hidden>
            <div data-part="Gallery bar" className="gallery-bar-thumb" onPointerDown={grabBar}>
              <i />
            </div>
          </div>
          {menu && (
            <ChapterMenu
              items={chapters}
              page={at}
              under={{ top: headRef.current?.offsetHeight ?? 56 }}
              onClose={() => setMenu(false)}
              onPick={goTo}
            />
          )}
        </header>
        <div className="gallery-wall">
          {shelves.map((shelf) => (
            <div key={shelf[0].pages[0]} className="gallery-shelf" data-shared={shelf.length > 1 ? '' : undefined}>
              {shelf.map((room) => (
                <section
                  key={room.pages[0]}
                  className="gallery-room"
                  data-first={room.pages[0]}
                  aria-label={room.title ?? undefined}
                  style={shelf.length > 1 ? ({ '--span': room.pages.length } as React.CSSProperties) : undefined}
                >
                  {/* a title-less room (pages before the first chapter) keeps the line when it
                      shares a row, so its pages sit level with a titled neighbour's */}
                  {(room.title || shelf.length > 1) && <h3 className="gallery-room-title">{room.title ?? ' '}</h3>}
                  <div className="gallery-hang">
                    {room.pages.map((n) => (
                      <Piece
                        key={n}
                        n={n}
                        // the pages it opens on from the start; once the page has landed, near the
                        // screen (and the page you were on wherever it is)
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

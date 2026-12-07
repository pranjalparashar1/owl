import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { VERSION } from '../lib/pwaUpdate';
import { countTap, devOn, loadDev, setDev } from '../features/dev/flag';
import type { BookRecord, ReaderTheme } from '../types';
import type { Settings } from '../lib/settings';
import { deleteBook, listBooks, pruneOldThumbs } from '../db/libraryDb';
import { importBook } from '../services/importBook';
import { prefersReducedMotion, useFocusTrap } from '../hooks/useFocusTrap';
import SettingsPanel from './SettingsPanel';
import { GearIcon, MoreIcon, OwlMark, PlusIcon, TrashIcon } from './icons';

// 2.7: loaded on first open; nothing of it runs while the library is just shown
const StorageSheet = lazy(() => import('./StorageSheet'));

interface Props {
  onOpen: (book: BookRecord) => void;
  settings: Settings;
  onSettings: (patch: Partial<Settings>) => void;
}

/** 2.7.5.2 (pranjal): Import asks PDF or EPUB, so the Files picker (and its search) shows only that kind */
const ACCEPT = { pdf: '.pdf,application/pdf', epub: '.epub,application/epub+zip' } as const;
type Kind = keyof typeof ACCEPT;
const PALETTE = ['#7c2d12', '#1e3a5f', '#14532d', '#4c1d95', '#713f12', '#134e4a', '#831843', '#3f3f46'];

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function formatSize(bytes: number) {
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** `small` (2.7 Shelf and List): a cover without a picture keeps only its title, set smaller. */
function Cover({ book, small }: { book: BookRecord; small?: boolean }) {
  if (book.coverDataUrl) {
    return <img src={book.coverDataUrl} alt="" className="h-full w-full object-cover" draggable={false} />;
  }
  const color = PALETTE[hash(book.title) % PALETTE.length];
  if (small)
    return (
      <div className="flex h-full w-full items-end p-1.5 text-left" style={{ background: color, color: '#f5efe4' }}>
        <div className="font-serif text-[9px] leading-tight font-semibold break-words line-clamp-5">{book.title}</div>
      </div>
    );
  return (
    <div className="flex h-full w-full flex-col justify-between p-3 text-left" style={{ background: color, color: '#f5efe4' }}>
      <div className="h-px w-8 bg-current opacity-50" />
      <div>
        <div className="font-serif text-[15px] leading-snug font-semibold line-clamp-5">{book.title}</div>
        {book.author && <div className="mt-2 text-[11px] tracking-wide uppercase opacity-75 line-clamp-2">{book.author}</div>}
      </div>
    </div>
  );
}

/** Tap opens, a hold (or the context menu) opens the book's options. Shared by every library view. */
function usePress(onOpen: () => void, onMenu: () => void) {
  const pressTimer = useRef<number | undefined>(undefined);
  const longPressed = useRef(false);
  const pressAt = useRef({ x: 0, y: 0 });
  // 2.4.2: no haptic switch on the card (2.3 had one for the hold's tick). WebKit's switch claims
  // every touch that starts on it (CheckboxSwitch::handleTouchEvent default-handles touchstart, and
  // EventHandler counts that as a swallowed touch, so iOS won't scroll it), then clicks on release:
  // a scroll that began on a cover didn't scroll and opened the book instead
  const cancel = () => window.clearTimeout(pressTimer.current);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      longPressed.current = false;
      pressAt.current = { x: e.clientX, y: e.clientY };
      pressTimer.current = window.setTimeout(() => {
        longPressed.current = true;
        navigator.vibrate?.(10);
        onMenu();
      }, 550);
    },
    onPointerMove: (e: React.PointerEvent) => {
      // a press that wanders isn't a hold
      if (Math.hypot(e.clientX - pressAt.current.x, e.clientY - pressAt.current.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      cancel();
      if (!longPressed.current) onMenu();
      longPressed.current = true;
    },
    onClick: () => {
      if (!longPressed.current) onOpen();
    },
  };
}

type BookProps = { book: BookRecord; onOpen: () => void; onMenu: () => void };

const progressOf = (book: BookRecord) => Math.round(book.progress?.percentage || 0);
const statusLine = (book: BookRecord, pct: number) =>
  `${pct > 0 ? `${pct}% read` : 'Not started'}${book.author ? ` · ${book.author}` : ''}`;

/** The reading progress along a cover's foot (Design.md: a 4 px accent bar on a paper track). */
function CoverProgress({ pct, thin }: { pct: number; thin?: boolean }) {
  if (pct <= 0) return null;
  return (
    <div className={`absolute inset-x-0 bottom-0 bg-bg/70 ${thin ? 'h-[3px]' : 'h-1'}`}>
      <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Expanded (the library before 2.7): a big cover, its title and progress under it. */
function BookCard({ book, onOpen, onMenu }: BookProps) {
  const press = usePress(onOpen, onMenu);
  const pct = progressOf(book);

  return (
    <div className="group relative">
      <button data-part="Book card" className="no-callout block w-full text-left" {...press} aria-label={`Open ${book.title}`}>
        <div className="relative aspect-[2/3] overflow-hidden rounded-md bg-fill shadow-[0_1px_2px_rgb(0_0_0/0.12),0_6px_16px_-6px_rgb(0_0_0/0.25)] ring-1 ring-line transition-transform group-active:scale-[0.98]">
          <Cover book={book} />
          <CoverProgress pct={pct} />
        </div>
        <div className="mt-2 pr-7">
          <div className="text-[14px] leading-tight font-medium line-clamp-2">{book.title}</div>
          <div className="mt-0.5 text-[12px] text-muted truncate">{statusLine(book, pct)}</div>
        </div>
      </button>
      <button
        data-part="Book options button"
        onClick={onMenu}
        className="absolute right-0 bottom-0 -mr-1.5 rounded-full p-1.5 text-muted active:bg-fill"
        aria-label={`Options for ${book.title}`}
      >
        <MoreIcon />
      </button>
    </div>
  );
}

/** 2.7 Shelf: small covers standing on shelves, no words under them (the cover carries the title;
 * a hold opens the options). As many to a shelf as fit at SHELF_MIN px or more. */
const SHELF_MIN = 72;
const SHELF_GAP = 14;
function Shelves({
  books,
  onOpen,
  onMenu,
}: {
  books: BookRecord[];
  onOpen: (b: BookRecord) => void;
  onMenu: (b: BookRecord) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(4);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setCols(Math.max(3, Math.floor((el.clientWidth - 8 + SHELF_GAP) / (SHELF_MIN + SHELF_GAP))));
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const rows: BookRecord[][] = [];
  for (let i = 0; i < books.length; i += cols) rows.push(books.slice(i, i + cols));
  return (
    <div ref={ref} className="library-shelves">
      {rows.map((row, r) => (
        <div key={r} className="shelf">
          <div className="shelf-row" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, columnGap: SHELF_GAP }}>
            {row.map((b) => (
              <ShelfBook key={b.id} book={b} onOpen={() => onOpen(b)} onMenu={() => onMenu(b)} />
            ))}
          </div>
          <div className="shelf-ledge" aria-hidden />
        </div>
      ))}
    </div>
  );
}

function ShelfBook({ book, onOpen, onMenu }: BookProps) {
  const press = usePress(onOpen, onMenu);
  const pct = progressOf(book);
  return (
    <button
      data-part="Book card"
      className="no-callout group block w-full"
      {...press}
      aria-label={`Open ${book.title}. ${statusLine(book, pct)}`}
    >
      <div className="shelf-book relative aspect-[2/3] overflow-hidden rounded-[3px] bg-fill ring-1 ring-line transition-transform group-active:scale-[0.97]">
        <Cover book={book} small />
      </div>
      {/* every book keeps the bar's lane, so the covers stand in one line */}
      <div className="shelf-progress" data-empty={pct > 0 ? undefined : ''} aria-hidden>
        <i style={{ width: `${pct}%` }} />
      </div>
    </button>
  );
}

/** 2.7 List: one row per book, a small cover, its title, progress and author. */
function BookRow({ book, onOpen, onMenu }: BookProps) {
  const press = usePress(onOpen, onMenu);
  const pct = progressOf(book);
  return (
    <li className="relative flex items-center">
      <button
        data-part="Book card"
        className="no-callout flex min-w-0 flex-1 items-center gap-3.5 py-2 pr-10 text-left active:opacity-60"
        {...press}
        aria-label={`Open ${book.title}`}
      >
        <div className="relative aspect-[2/3] w-11 shrink-0 overflow-hidden rounded-[3px] bg-fill ring-1 ring-line">
          <Cover book={book} small />
          <CoverProgress pct={pct} thin />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] leading-snug font-medium line-clamp-2">{book.title}</div>
          <div className="mt-0.5 truncate text-[13px] text-muted">{statusLine(book, pct)}</div>
        </div>
      </button>
      <button
        data-part="Book options button"
        onClick={onMenu}
        className="absolute right-0 -mr-2 flex h-11 w-11 items-center justify-center rounded-full text-muted active:bg-fill"
        aria-label={`Options for ${book.title}`}
      >
        <MoreIcon />
      </button>
    </li>
  );
}

function ConfirmDelete({ book, onCancel, onConfirm }: { book: BookRecord; onCancel: () => void; onConfirm: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);
  return (
    <div
      data-part="Scrim"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center animate-fade-in"
      onClick={onCancel}
    >
      <div
        data-part="Delete dialog"
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="del-title"
        className="animate-sheet-up pb-safe w-full max-w-sm rounded-sheet bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="del-title" className="text-[17px] font-semibold">
          Delete “{book.title}”?
        </h2>
        <p className="mt-1 text-[14px] text-muted tabular-nums">{formatSize(book.fileSize || 0)}</p>
        <div className="mt-5 flex gap-2">
          <button
            data-part="Delete dialog"
            onClick={onCancel}
            className="flex-1 rounded-xl bg-fill py-3 text-[15px] font-medium active:bg-fill-strong"
          >
            Cancel
          </button>
          <button
            data-part="Delete dialog"
            onClick={onConfirm}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-fill py-3 text-[15px] font-semibold text-danger active:bg-fill-strong"
          >
            <TrashIcon size={18} /> Delete
          </button>
        </div>
      </div>
    </div>
  );
}

export default function LibraryView({ onOpen, settings, onSettings }: Props) {
  // Library settings (2.0.5): the reader's settings panel with only the theme swatches
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [panelAt, setPanelAt] = useState<{ top: string; originRight: number }>();
  const headerRef = useRef<HTMLElement>(null);
  const toggleSettings = (gear: HTMLElement) => {
    if (!settingsOpen) {
      // measured on the tap, so the panel hangs off this header and grows from the ⚙
      const g = gear.getBoundingClientRect();
      const p = document.querySelector<HTMLElement>('.settings-panel');
      const right = p ? p.offsetLeft + p.offsetWidth : window.innerWidth - 12;
      setPanelAt({
        top: `${headerRef.current!.getBoundingClientRect().bottom + 4}px`,
        originRight: right - (g.left + g.right) / 2,
      });
    }
    setSettingsOpen((o) => !o);
  };
  const onTheme = (theme: ReaderTheme) => {
    if (theme === settings.theme) return;
    const apply = () => flushSync(() => onSettings({ theme }));
    if (document.startViewTransition && !prefersReducedMotion()) document.startViewTransition(apply);
    else apply();
  };
  const view = settings.libraryView;
  const [storageOpen, setStorageOpen] = useState(false);
  const [books, setBooks] = useState<BookRecord[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<BookRecord | null>(null);
  const inputRef = useRef<Record<Kind, HTMLInputElement | null>>({ pdf: null, epub: null });
  /** which Import button's menu is open (the header's, or the empty shelf's) */
  const [importMenu, setImportMenu] = useState<'top' | 'empty' | null>(null);
  // 2.1.2: 7 taps on the version label turn on developer mode; the only hint is at 3 to go
  const taps = useRef({ n: 0, t: 0 });
  const [devHint, setDevHint] = useState<string | null>(null);
  const hintTimer = useRef<number | undefined>(undefined);
  const hint = (text: string) => {
    setDevHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setDevHint(null), 1600);
  };
  const onVersionTap = () => {
    if (devOn()) return;
    const left = countTap(taps.current, performance.now());
    if (left === 3) hint('3 taps to go');
    if (left === 0) {
      setDev(true);
      hint('Developer mode on');
      void loadDev();
    }
  };

  const refresh = () =>
    listBooks()
      .then(setBooks)
      .catch(() => setBooks([]));
  useEffect(() => {
    refresh();
    // 2.5.1: once, a few seconds in, so it never competes with opening a book
    const t = window.setTimeout(() => void pruneOldThumbs(), 5000);
    return () => window.clearTimeout(t);
  }, []);

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const errors: string[] = [];
    for (const file of Array.from(files)) {
      setBusy(`Importing “${file.name}”…`);
      try {
        await importBook(file);
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
      await refresh();
    }
    setBusy(null);
    if (errors.length) setError(errors.join(' '));
    for (const el of Object.values(inputRef.current)) if (el) el.value = '';
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const { id, title } = pendingDelete;
    setPendingDelete(null);
    try {
      await deleteBook(id);
    } catch {
      setError(`Couldn't delete “${title}”. Try again.`);
    }
    refresh();
  }

  // each kind's own file input, outside the menu so it outlives it while the picker is up
  const inputs = (Object.keys(ACCEPT) as Kind[]).map((k) => (
    <input
      key={k}
      data-part="Import menu"
      id={`import-${k}`}
      ref={(el) => {
        inputRef.current[k] = el;
      }}
      type="file"
      accept={ACCEPT[k]}
      multiple
      className="sr-only"
      tabIndex={-1}
      onChange={(e) => onFiles(e.target.files)}
    />
  ));
  const importButton = (at: 'top' | 'empty') => (
    <div className="relative">
      <button
        data-part="Import button"
        aria-haspopup="menu"
        aria-expanded={importMenu === at}
        onClick={() => setImportMenu(importMenu === at ? null : at)}
        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-cta px-4 text-[14px] leading-none font-semibold text-cta-fg active:opacity-80"
      >
        <PlusIcon size={16} strokeWidth={2.7} /> Import
      </button>
      {importMenu === at && (
        <>
          <div data-part="Scrim" className="fixed inset-0 z-30" onClick={() => setImportMenu(null)} />
          <div
            role="menu"
            aria-label="Import"
            className={`chapter-menu absolute top-full z-40 mt-2 w-36 overflow-hidden rounded-sheet bg-surface py-1.5 text-left text-fg shadow-[var(--shadow-float)] ring-1 ring-line ${
              at === 'top' ? 'right-0 origin-top-right' : 'left-1/2 -translate-x-1/2'
            }`}
          >
            {(Object.keys(ACCEPT) as Kind[]).map((k) => (
              <label
                key={k}
                data-part="Import menu"
                role="menuitem"
                htmlFor={`import-${k}`}
                // the label opens its input's picker; the menu closes once the tap is done
                onClick={() => window.setTimeout(() => setImportMenu(null), 0)}
                className="flex w-full cursor-pointer items-center px-4 py-2.5 text-[15px] font-medium active:bg-fill"
              >
                {k.toUpperCase()}
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="h-dvh-safe no-scrollbar overflow-y-auto bg-bg">
      {inputs}
      {/* Fixed, opaque, no backdrop-filter, and its buttons sit below the band iOS 26 blurs
          under the status bar (see .library-header). */}
      <header ref={headerRef} className="library-header fixed inset-x-0 top-0 z-20 border-b border-line bg-chrome">
        <div className="library-header-row px-safe mx-auto flex max-w-5xl items-center justify-between">
          <div className="flex items-center gap-2.5">
            <OwlMark size={28} />
            <h1 className="font-serif text-[21px] font-semibold tracking-tight">Owl</h1>
          </div>
          <div className="flex items-center gap-1">
            <button
              data-part="Library settings"
              onClick={(e) => toggleSettings(e.currentTarget)}
              aria-label="Settings"
              aria-expanded={settingsOpen}
              className="flex h-11 w-9 items-center justify-center rounded-full text-tint active:opacity-50"
            >
              <GearIcon
                size={22}
                style={{ transform: settingsOpen ? 'rotate(60deg)' : 'none', transition: 'transform 500ms var(--spring)' }}
              />
            </button>
            {importButton('top')}
          </div>
        </div>
      </header>

      <main
        className="px-safe pb-safe mx-auto max-w-5xl pb-10"
        style={{ paddingTop: 'calc(56px + 20px + env(safe-area-inset-top) * 1.25)' }}
      >
        {busy && (
          <div role="status" className="mb-4 flex items-center gap-2 rounded-xl bg-fill px-4 py-3 text-[14px]">
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent border-t-transparent" />
            {busy}
          </div>
        )}
        {error && (
          <div role="alert" className="mb-4 rounded-xl bg-danger/10 px-4 py-3 text-[14px] text-danger">
            {error}
          </div>
        )}

        {books && books.length === 0 && !busy && (
          <div className="mx-auto mt-12 max-w-sm text-center">
            <div className="mx-auto mb-5 w-fit opacity-90">
              <OwlMark size={72} />
            </div>
            <h2 className="font-serif text-[22px] font-semibold">Your shelf is empty</h2>
            <div className="mt-6 flex justify-center">{importButton('empty')}</div>
          </div>
        )}

        {books && books.length > 0 && (
          <>
            <h2 className="mb-3 text-[13px] font-semibold tracking-wider text-muted uppercase">Library</h2>
            {/* 2.7: Library settings > View */}
            {view === 'shelf' ? (
              <Shelves books={books} onOpen={onOpen} onMenu={setPendingDelete} />
            ) : view === 'list' ? (
              <ul className="library-list divide-y divide-line" data-view="list">
                {books.map((b) => (
                  <BookRow key={b.id} book={b} onOpen={() => onOpen(b)} onMenu={() => setPendingDelete(b)} />
                ))}
              </ul>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-x-4 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
                {books.map((b) => (
                  <BookCard key={b.id} book={b} onOpen={() => onOpen(b)} onMenu={() => setPendingDelete(b)} />
                ))}
              </div>
            )}
          </>
        )}
        {/* which version is running; plain text since 2.0.4.13 */}
        {/* 2.1.2: tap it 7 times for developer mode; 44 pt tall so the taps land */}
        <p
          data-part="Version label"
          onClick={onVersionTap}
          className="no-callout mx-auto mt-10 w-fit px-4 py-3.5 text-center text-[12px] leading-4 text-muted tabular-nums select-none"
        >
          Owl {VERSION}
        </p>
      </main>

      <SettingsPanel
        open={settingsOpen}
        settings={settings}
        onTheme={onTheme}
        onMode={(readingMode) => onSettings({ readingMode })}
        onView={(libraryView) => onSettings({ libraryView })}
        onStorage={() => {
          setSettingsOpen(false);
          setStorageOpen(true);
        }}
        onClose={() => setSettingsOpen(false)}
        label="Settings"
        top={panelAt?.top}
        originRight={panelAt?.originRight}
      />
      {devHint && (
        <div
          role="status"
          className="pointer-events-none fixed inset-x-0 z-[70] flex justify-center"
          style={{ bottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}
        >
          <div
            key={devHint}
            data-part="Dev hint"
            className="animate-pill-in rounded-full bg-fg px-4 py-2 text-[14px] font-medium text-bg"
          >
            {devHint}
          </div>
        </div>
      )}
      {storageOpen && (
        <Suspense fallback={null}>
          <StorageSheet onClose={() => setStorageOpen(false)} />
        </Suspense>
      )}
      {pendingDelete && <ConfirmDelete book={pendingDelete} onCancel={() => setPendingDelete(null)} onConfirm={confirmDelete} />}
    </div>
  );
}

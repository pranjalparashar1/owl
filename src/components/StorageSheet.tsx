/**
 * 2.7 Storage (back from 1.6, which 1.8.5 deleted with its lookup modes): what Owl keeps on this
 * device. One bar split by kind (books, page pictures, lookups, the rest), then every book by
 * size. Page pictures and lookups can be cleared here: Owl makes them again as it needs them.
 * Books are deleted from the library (⋯ or a long press), as before.
 */
import { useEffect, useRef, useState } from 'react';
import { clearLookups, clearPagePictures, storageReport, type StorageReport } from '../db/libraryDb';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { CloseIcon } from './icons';

export function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes <= 0) return '0 KB';
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

type Kind = 'books' | 'pictures' | 'lookups' | 'other';
/** The accent and its tints (Design.md: tints are the accent at lower strength); the rest is ink. */
const KINDS: Array<{ id: Kind; label: string }> = [
  { id: 'books', label: 'Books' },
  { id: 'pictures', label: 'Page pictures' },
  { id: 'lookups', label: 'Lookups' },
  { id: 'other', label: 'Owl and other data' },
];

export default function StorageSheet({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<StorageReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState<'pictures' | 'lookups' | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);

  const load = () =>
    storageReport().then(
      (r) => setInfo(r),
      () => setFailed(true),
    );
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const clear = async () => {
    if (!confirm) return;
    setBusy(true);
    await (confirm === 'pictures' ? clearPagePictures() : clearLookups()).catch(() => {});
    setConfirm(null);
    setBusy(false);
    await load();
  };

  const sizes: Record<Kind, number> = { books: 0, pictures: 0, lookups: 0, other: 0 };
  if (info) {
    sizes.books = info.books.reduce((a, b) => a + b.file, 0);
    sizes.pictures = info.pictures;
    sizes.lookups = info.lookups.bytes;
    const known = sizes.books + sizes.pictures + sizes.lookups;
    // the browser's own count includes the app, covers, Perch and Spread's words; it can also come
    // out under what the parts hold (compression, rounding), so the rest is never negative
    sizes.other = info.usage !== undefined ? Math.max(0, info.usage - known) : 0;
  }
  const total = sizes.books + sizes.pictures + sizes.lookups + sizes.other;
  const biggest = info?.books[0] ? info.books[0].file + info.books[0].pictures + info.books[0].extra : 1;

  return (
    <div
      data-part="Scrim"
      className="fixed inset-0 z-[55] flex items-end justify-center bg-black/40 sm:items-center sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="storage-title"
        className="animate-sheet-up pb-safe flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-sheet bg-surface text-fg shadow-2xl outline-none sm:rounded-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center px-4 pt-4 pb-1">
          <h2 id="storage-title" className="flex-1 text-[17px] font-semibold">
            Storage
          </h2>
          <button
            data-part="Storage sheet"
            onClick={onClose}
            className="-mr-1.5 flex h-11 w-11 items-center justify-center"
            aria-label="Close storage"
          >
            <span className="rounded-full bg-fill p-2">
              <CloseIcon size={16} />
            </span>
          </button>
        </div>

        <div className="overflow-y-auto overscroll-contain px-4 pb-5" aria-busy={!info}>
          <p className="mt-1 text-[28px] leading-9 font-semibold tracking-tight tabular-nums" data-storage-total>
            {info ? formatBytes(total) : failed ? '—' : '…'}
          </p>
          <p className="text-[13px] text-muted tabular-nums">
            {failed
              ? "Owl couldn't read its storage."
              : info?.quota
                ? `used of ${formatBytes(info.quota)} Owl may use`
                : 'used on this device'}
          </p>

          <div className="storage-bar mt-4" role="img" aria-label="Space used by kind">
            {info &&
              total > 0 &&
              KINDS.map((k) =>
                sizes[k.id] > 0 ? <i key={k.id} data-kind={k.id} style={{ flexGrow: sizes[k.id], minWidth: 3 }} /> : null,
              )}
          </div>

          <dl className="mt-3 divide-y divide-line">
            {KINDS.map((k) => {
              const clearable = (k.id === 'pictures' || k.id === 'lookups') && sizes[k.id] > 0;
              return (
                <div key={k.id} className="flex h-11 items-center gap-2.5">
                  <span className="storage-dot" data-kind={k.id} aria-hidden />
                  <dt className="flex-1 text-[15px]">
                    {k.label}
                    {k.id === 'lookups' && info && info.lookups.count > 0 && (
                      <span className="ml-1.5 text-[13px] text-muted tabular-nums">{info.lookups.count}</span>
                    )}
                  </dt>
                  <dd className="text-[15px] text-muted tabular-nums">{info ? formatBytes(sizes[k.id]) : '…'}</dd>
                  {clearable && (
                    <button
                      data-part="Storage sheet"
                      onClick={() => setConfirm(k.id as 'pictures' | 'lookups')}
                      className="-mr-2 h-11 rounded-full px-2.5 text-[14px] font-semibold text-accent active:opacity-50"
                      aria-label={`Clear ${k.label.toLowerCase()}`}
                    >
                      Clear
                    </button>
                  )}
                </div>
              );
            })}
          </dl>

          {confirm && (
            <div className="mt-3 rounded-xl bg-fill p-3" role="alertdialog" aria-labelledby="storage-q">
              <p id="storage-q" className="text-[14px]">
                {confirm === 'pictures'
                  ? 'Clear page pictures? Classic draws them again as you read.'
                  : `Clear ${info?.lookups.count ?? ''} saved lookups and their photos? They load again when you look something up.`}
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  data-part="Storage sheet"
                  onClick={() => setConfirm(null)}
                  className="flex-1 rounded-xl bg-fill py-2.5 text-[15px] font-medium active:bg-fill-strong"
                >
                  Cancel
                </button>
                <button
                  data-part="Storage sheet"
                  onClick={clear}
                  disabled={busy}
                  className="flex-1 rounded-xl bg-fill py-2.5 text-[15px] font-semibold text-danger active:bg-fill-strong disabled:opacity-50"
                >
                  {busy ? 'Clearing…' : 'Clear'}
                </button>
              </div>
            </div>
          )}

          {info && info.books.length > 0 && (
            <>
              <h3 className="mt-5 mb-1 text-[12px] font-semibold tracking-wider text-muted uppercase">Books</h3>
              <ul className="divide-y divide-line" aria-label="Books by size">
                {info.books.map((b) => {
                  const size = b.file + b.pictures + b.extra;
                  return (
                    <li key={b.id} className="py-2.5">
                      <div className="flex items-baseline gap-3">
                        <span className="min-w-0 flex-1 truncate text-[15px]">{b.title}</span>
                        <span className="text-[14px] text-muted tabular-nums">{formatBytes(size)}</span>
                      </div>
                      <div className="storage-book mt-1.5" aria-hidden>
                        <i style={{ width: `${Math.max(1, (size / biggest) * 100)}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

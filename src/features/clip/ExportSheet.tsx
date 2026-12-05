/**
 * Export studio for a clip: an image (the book's own pages, or an Editorial typeset card, in any
 * theme, with tapped sentences
 * highlighted), a cropped PDF, or Markdown. Loaded on demand; pdf-lib is imported only
 * when a PDF is actually made.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBookFile } from '../../db/libraryDb';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import type { PDFDocumentProxy } from '../../lib/pdfjs';
import type { BookRecord, ClipRange, ReaderTheme } from '../../types';
import { CloseIcon } from '../../components/icons';
import {
  CONTENT_WIDTH,
  editorialContent,
  frames,
  originalContent,
  slideBlobs,
  MARKS,
  type Content,
  type Mark,
  type Slide,
  type Style,
} from './compose';
import { spanLabel } from './layout';
import { canShareFile, fileName, shareFile } from './share';
import { citationText, passageBlocks, toMarkdown, type Block, type Citation } from './text';

type Format = 'image' | 'pdf' | 'markdown';

interface Props {
  book: BookRecord;
  range: ClipRange;
  /** null for an EPUB (2.5): no PDF and no Original image, only text set again */
  doc: PDFDocumentProxy | null;
  /** 2.5, EPUB: the passage's text, from the book's own blocks */
  passage?: (range: ClipRange) => Promise<Block[]>;
  theme: ReaderTheme;
  onClose: () => void;
  /** Back to Clip Mode with this range, to move the handles. */
  /** Offered when the clip isn't saved yet (it came straight from a text selection). */
  onSave?: (range: ClipRange) => Promise<void>;
}

interface Result {
  format: Format;
  files: File[];
  urls: string[];
  text?: string;
  hits?: Slide['hits'][];
  sizes?: Array<{ w: number; h: number }>;
}

// the reader's own choices, remembered on this device
const PREFS = 'owl.export.v1';
interface Prefs {
  style: Style;
}
function loadPrefs(): Prefs {
  const d: Prefs = { style: 'original' };
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}');
    if (p.style === 'original' || p.style === 'editorial') d.style = p.style;
  } catch {
    /* storage unavailable */
  }
  return d;
}

/** A passage's text: from the PDF's text layer, or (2.5, EPUB) from the book's own blocks. */
const blocksOf = (doc: PDFDocumentProxy | null, passage: Props['passage'], r: ClipRange): Promise<Block[]> =>
  doc ? passageBlocks(doc, r) : (passage?.(r) ?? Promise.resolve([]));

export default function ExportSheet({ book, range, doc, passage, theme, onClose, onSave }: Props) {
  const [format, setFormat] = useState<Format>('image');
  const [prefs, setPrefs] = useState(loadPrefs);
  // 2.5.4 (pranjal): the swatch is the colour of the next tap, not of every highlight. Gold to start.
  const [mark, setMark] = useState<Mark>('gold');
  // 2.5: an EPUB has no pages to picture, so its image is always Editorial
  const style: Style = doc ? prefs.style : 'editorial';
  const setPref = (patch: Partial<Prefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(PREFS, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  // a dark reader exports on true black by default: #1f1f1f looks grey once it's in a chat
  const [imgTheme, setImgTheme] = useState<ReaderTheme>(theme === 'dark' ? 'black' : theme);
  const [highlights, setHighlights] = useState<ReadonlyMap<number, Mark>>(new Map());
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  // 2.4.5.7 (pranjal: every tap made Owl flash): a redraw (highlight, colour, theme) takes a moment,
  // and dimming the preview and the Share/Download buttons for it blinked the sheet on each tap. The
  // busy look shows only when the wait is long enough to notice.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return setSlow(false);
    const t = window.setTimeout(() => setSlow(true), 400);
    return () => window.clearTimeout(t);
  }, [busy]);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);
  const label = spanLabel(range);
  const cite: Citation = useMemo(() => ({ title: book.title, author: book.author, range }), [book, range]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // ---- image: the content is built once per style, theme and width (the slow part: rendering
  // pages or setting type), then framed again for every highlight change.
  const built = useRef<{ key: string; content: Promise<Content> } | null>(null);
  useEffect(
    () => () => {
      built.current?.content.then((c) => (c.canvas.width = 0)).catch(() => {});
    },
    [],
  );
  useEffect(() => {
    if (format !== 'image') return;
    let alive = true;
    setBusy(true);
    setError(null);
    (async () => {
      const width = CONTENT_WIDTH;
      const key = `${style}|${imgTheme}|${width}`;
      if (built.current?.key !== key) {
        // free the old bitmap once nothing is drawing from it (iOS counts canvas memory tightly)
        built.current?.content.then((c) => (c.canvas.width = 0)).catch(() => {});
        const content =
          style === 'editorial'
            ? blocksOf(doc, passage, range).then((blocks) => editorialContent(blocks, imgTheme, width))
            : originalContent(doc!, range, imgTheme, width);
        built.current = { key, content };
      }
      const content = await built.current.content;
      if (!alive) return;
      const slides = frames(content, { footer: citationText(cite), highlights });
      const hits = slides.map((sl) => sl.hits);
      const sizes = slides.map((sl) => ({ w: sl.canvas.width, h: sl.canvas.height }));
      const blobs = await slideBlobs(slides);
      if (!alive) return;
      const files = blobs.map(
        (b, i) =>
          new File([b], fileName(book.title, blobs.length > 1 ? `${label} ${i + 1}` : label, 'png'), {
            type: 'image/png',
          }),
      );
      const urls = files.map((f) => URL.createObjectURL(f));
      // decoded before it's shown, so the preview swaps in place instead of blanking (2.4.5.7)
      await Promise.all(
        urls.map((u) => {
          const im = new Image();
          im.src = u;
          return im.decode().catch(() => {});
        }),
      );
      if (!alive) return urls.forEach((u) => URL.revokeObjectURL(u));
      setResult({ format: 'image', files, urls, hits, sizes });
    })()
      .catch((e) => {
        if (!alive) return;
        built.current = null;
        setError(e instanceof Error ? e.message : "Couldn't export this clip.");
      })
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [format, style, imgTheme, highlights, doc, passage, range, cite, book.title, label]);
  useEffect(() => setHighlights(new Map()), [style, range]);

  // ---- PDF and Markdown
  useEffect(() => {
    if (format === 'image') return;
    let alive = true;
    setBusy(true);
    setError(null);
    setCopied(false);
    (async () => {
      let file: File;
      let text: string | undefined;
      if (format === 'pdf' && doc) {
        const pdf = await import('./pdf');
        const stored = await getBookFile(book.id);
        if (!stored) throw new Error('The book file is missing.');
        const bytes = await pdf.exportCroppedPdf(stored.data, doc, range, cite);
        file = new File([bytes as BlobPart], fileName(book.title, label, 'pdf'), { type: 'application/pdf' });
      } else {
        text = toMarkdown(await blocksOf(doc, passage, range), cite);
        file = new File([text], fileName(book.title, label, 'md'), { type: 'text/markdown' });
      }
      if (!alive) return;
      setResult({ format, files: [file], urls: [URL.createObjectURL(file)], text });
    })()
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Couldn't export this clip."))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [format, doc, passage, range, cite, book.id, book.title, label]);
  useEffect(
    () => () => {
      result?.urls.forEach((u) => URL.revokeObjectURL(u));
    },
    [result],
  );

  const files = result && result.format === format ? result.files : [];
  const share = files.length > 0 && canShareFile(files);
  const copy = async () => {
    if (!result?.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Use Download instead.");
    }
  };
  const downloadAll = () => {
    result?.urls.forEach((u, i) =>
      window.setTimeout(() => {
        const a = document.createElement('a');
        a.href = u;
        a.download = files[i].name;
        a.click();
      }, i * 250),
    );
  };

  /** Tap a sentence to highlight it in the chosen colour; tap a highlight in another colour to recolour
   * it, in its own colour to clear it (2.5.4). */
  const onPreviewTap = (slide: number) => (e: React.MouseEvent<HTMLImageElement>) => {
    const hits = result?.hits?.[slide];
    const size = result?.sizes?.[slide];
    if (!hits || !size) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * size.w;
    const y = ((e.clientY - r.top) / r.height) * size.h;
    const slop = size.w * 0.01;
    const hit = hits.find((h) => x >= h.x - slop && x <= h.x + h.w + slop && y >= h.y - slop && y <= h.y + h.h + slop);
    if (!hit) return;
    setHighlights((cur) => {
      const next = new Map(cur);
      if (next.get(hit.id) === mark) next.delete(hit.id);
      else next.set(hit.id, mark);
      return next;
    });
  };

  const seg = (on: boolean) => `h-9 text-[14px]${on ? ' seg-on' : ''}`;
  const themeName = (t: ReaderTheme) =>
    t === 'light' ? (style === 'editorial' ? 'Paper' : 'Light') : t[0].toUpperCase() + t.slice(1);
  const slides = format === 'image' && result?.format === 'image' ? result.urls : [];

  return (
    <div
      data-part="Scrim"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        data-part="Export sheet"
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        className="animate-sheet-up pb-safe flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden rounded-t-sheet bg-surface text-fg shadow-2xl sm:rounded-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-4 pt-4 pb-2">
          <h2 id="export-title" className="min-w-0 flex-1 truncate text-[17px] font-semibold">
            Export {label}
          </h2>
          {onSave && (
            <button
              data-part="Export header"
              disabled={saved}
              onClick={async () => {
                await onSave(range);
                setSaved(true);
              }}
              className="rounded-full px-3 py-1.5 text-[14px] font-medium active:bg-fill disabled:opacity-60"
            >
              {saved ? 'Saved to clips' : 'Save to clips'}
            </button>
          )}
          <button data-part="Export header" onClick={onClose} className="rounded-full bg-fill p-2" aria-label="Close export">
            <CloseIcon size={18} />
          </button>
        </div>
        <div className="overflow-y-auto px-4 pb-4">
          <div className={`seg ${doc ? 'grid-cols-3' : 'grid-cols-2'}`} role="radiogroup" aria-label="Format">
            {(
              [
                ['image', 'Image'],
                ['pdf', 'PDF'],
                ['markdown', 'Markdown'],
              ] as const
            )
              .filter(([id]) => doc || id !== 'pdf')
              .map(([id, name]) => (
                <button
                  data-part="Export options"
                  key={id}
                  role="radio"
                  aria-checked={format === id}
                  onClick={() => setFormat(id)}
                  className={seg(format === id)}
                >
                  {name}
                </button>
              ))}
          </div>

          {format === 'image' && (
            <div className="mt-2.5 space-y-2">
              {doc && (
                <div className="seg grid-cols-2" role="radiogroup" aria-label="Style">
                  {(
                    [
                      ['original', 'Original'],
                      ['editorial', 'Editorial'],
                    ] as const
                  ).map(([id, name]) => (
                    <button
                      data-part="Export options"
                      key={id}
                      role="radio"
                      aria-checked={style === id}
                      onClick={() => setPref({ style: id })}
                      className={seg(style === id)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              )}
              <div className="seg grid-cols-4" role="radiogroup" aria-label="Image theme">
                {(['light', 'sepia', 'dark', 'black'] as const).map((t) => (
                  <button
                    data-part="Export options"
                    key={t}
                    role="radio"
                    aria-checked={imgTheme === t}
                    aria-label={t[0].toUpperCase() + t.slice(1)}
                    onClick={() => setImgTheme(t)}
                    className={seg(imgTheme === t)}
                  >
                    {themeName(t)}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-3 px-1">
                <p className="text-[13px] text-muted">{highlights.size ? '' : 'Tap a sentence to highlight'}</p>
                <div className="flex gap-1" role="radiogroup" aria-label="Highlight colour">
                  {(Object.keys(MARKS) as Mark[]).map((m) => (
                    <button
                      data-part="Export options"
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={mark === m}
                      aria-label={`${MARKS[m].name} highlight`}
                      onClick={() => setMark(m)}
                      className="grid h-9 w-9 place-items-center rounded-full"
                    >
                      <span
                        className="block h-6 w-6 rounded-full"
                        style={{
                          background: MARKS[m].light,
                          boxShadow: mark === m ? '0 0 0 2px var(--surface), 0 0 0 4px var(--fg)' : 'inset 0 0 0 1px var(--line)',
                        }}
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="relative mt-3 min-h-[120px] overflow-hidden rounded-xl bg-fill ring-1 ring-line" aria-busy={busy}>
            {busy && !slides.length && <div className="skeleton h-[160px] rounded-none" aria-label="Preparing" />}
            {error && (
              <p role="alert" className="p-4 text-[14px] text-danger">
                {error}
              </p>
            )}
            {!error && slides.length > 0 && (
              <div
                className={`flex snap-x snap-mandatory gap-2 overflow-x-auto ${slides.length > 1 ? 'p-2' : ''} ${slow ? 'opacity-70' : ''}`}
                data-testid="slides"
              >
                {slides.map((u, i) => (
                  <div
                    key={i}
                    className={`relative shrink-0 snap-center overflow-y-auto ${slides.length > 1 ? 'w-[82%]' : 'w-full'} max-h-[46dvh]`}
                  >
                    <img
                      data-part="Export preview"
                      src={u}
                      alt={slides.length > 1 ? `Clip preview ${i + 1} of ${slides.length}` : 'Clip preview'}
                      className="block h-auto w-full"
                      onClick={onPreviewTap(i)}
                    />
                    {slides.length > 1 && (
                      <span className="absolute top-1.5 right-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
                        {i + 1}/{slides.length}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
            {!busy && !error && result?.format === 'markdown' && format === 'markdown' && (
              <pre
                className="max-h-[40dvh] overflow-auto p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap"
                data-testid="markdown-preview"
              >
                {result.text}
              </pre>
            )}
            {!busy && !error && result?.format === 'pdf' && format === 'pdf' && files[0] && (
              <div className="p-4 text-[14px]">
                <div className="font-medium">{files[0].name}</div>
                <div className="text-muted">{Math.max(1, Math.round(files[0].size / 1024))} KB</div>
              </div>
            )}
          </div>

          <div className="mt-3 flex gap-2">
            {format === 'markdown' && (
              <button
                data-part="Export actions"
                onClick={copy}
                disabled={busy || !result}
                className={`flex-1 rounded-xl bg-cta py-3 text-[15px] font-semibold text-cta-fg ${slow || !result ? 'opacity-50' : ''}`}
              >
                {copied ? 'Copied' : 'Copy as Markdown'}
              </button>
            )}
            {share && format !== 'markdown' && (
              <button
                data-part="Export actions"
                disabled={busy}
                onClick={() => shareFile(files, `${book.title}, ${label}`)}
                className={`flex-1 rounded-xl bg-cta py-3 text-[15px] font-semibold text-cta-fg ${slow ? 'opacity-50' : ''}`}
              >
                {files.length > 1 ? `Share ${files.length} images` : 'Share'}
              </button>
            )}
            {files.length > 1 ? (
              <button
                data-part="Export actions"
                onClick={downloadAll}
                disabled={busy}
                className={`flex-1 rounded-xl py-3 text-[15px] font-semibold ${slow ? 'opacity-50' : ''} ${share ? 'bg-fill' : 'bg-cta text-cta-fg'}`}
              >
                Download all
              </button>
            ) : (
              <a
                data-part="Export actions"
                href={result && !busy ? result.urls[0] : undefined}
                download={files[0]?.name}
                aria-disabled={busy || !result}
                className={`flex flex-1 items-center justify-center rounded-xl py-3 text-[15px] font-semibold ${
                  share || format === 'markdown' ? 'bg-fill' : 'bg-cta text-cta-fg'
                } ${busy || !result ? 'pointer-events-none' : ''} ${slow || !result ? 'opacity-50' : ''}`}
              >
                Download
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

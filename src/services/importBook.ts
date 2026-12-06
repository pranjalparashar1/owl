import type { BookRecord } from '../types';
import { addBook, requestPersistentStorage } from '../db/libraryDb';

const COVER_W = 360;

export const isPdfFile = (file: File) => file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
/** 2.5 */
export const isEpubFile = (file: File) => file.name.toLowerCase().endsWith('.epub') || file.type === 'application/epub+zip';

const titleFromFilename = (name: string) =>
  name
    .replace(/\.zip$/i, '')
    .replace(/\.(pdf|epub)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Untitled';

async function pdfMeta(data: ArrayBuffer) {
  const { pdfjs } = await import('../lib/pdfjs');
  // pdf.js transfers the buffer it is given to its worker, so give it a copy.
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
  try {
    const meta = await doc.getMetadata().catch(() => null);
    const info = (meta?.info ?? {}) as { Title?: string; Author?: string; Subject?: string };
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: COVER_W / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport, background: '#ffffff' }).promise;
    return {
      title: info.Title?.trim() || undefined,
      author: info.Author?.trim() || undefined,
      coverDataUrl: canvas.toDataURL('image/jpeg', 0.8),
    };
  } finally {
    await doc.destroy();
  }
}

/** 2.5: an EPUB's title, author and cover (its own picture, drawn at the library's width). */
async function epubMeta(data: ArrayBuffer) {
  const { epubMeta: read } = await import('../features/epub/epub');
  const m = await read(data);
  let coverDataUrl: string | undefined;
  if (m.coverBytes) {
    try {
      const bmp = await createImageBitmap(new Blob([m.coverBytes as BlobPart], { type: m.coverType || 'image/jpeg' }));
      const canvas = document.createElement('canvas');
      canvas.width = COVER_W;
      canvas.height = Math.round((COVER_W * bmp.height) / Math.max(1, bmp.width));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close();
      coverDataUrl = canvas.toDataURL('image/jpeg', 0.8);
    } catch {
      /* an SVG or broken cover: the library draws its own */
    }
  }
  return { title: m.title, author: m.author, coverDataUrl };
}

/**
 * 2.7.5.2: what the file is, by its first bytes, then its name. A phone often hands over a book
 * with the wrong name or none: "Book.epub.zip" (an EPUB folder zipped on the way), a download saved
 * without its extension, a type of application/octet-stream.
 */
function kindOf(file: File, data: ArrayBuffer): 'pdf' | 'epub' | null {
  const head = new Uint8Array(data, 0, Math.min(data.byteLength, 1024));
  const ascii = String.fromCharCode(...head);
  if (ascii.includes('%PDF-')) return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b) {
    // a ZIP: an EPUB says so in its first entry (mimetype), or holds a container or package
    if (ascii.includes('application/epub+zip')) return 'epub';
    const tail = new TextDecoder('latin1').decode(new Uint8Array(data, Math.max(0, data.byteLength - 262144)));
    if (/META-INF\/container\.xml|\.opf/i.test(tail) || isEpubFile(file)) return 'epub';
    return null;
  }
  if (isPdfFile(file)) return 'pdf';
  return null;
}

export async function importBook(file: File): Promise<BookRecord> {
  requestPersistentStorage();
  const data = await file.arrayBuffer();
  const kind = kindOf(file, data);
  if (!kind) throw new Error(`"${file.name}" isn't a PDF or EPUB.`);
  const epub = kind === 'epub';
  let meta: { title?: string; author?: string; coverDataUrl?: string } = {};
  try {
    meta = epub ? await epubMeta(data) : await pdfMeta(data);
  } catch (e) {
    if (e instanceof Error && e.message === 'DRM')
      throw new Error(`"${file.name}" is locked with DRM, so it can only be read in the store's own app.`, { cause: e });
    throw new Error(`Couldn't open "${file.name}". Is it a valid ${epub ? 'EPUB' : 'PDF'}?`, { cause: e });
  }
  const now = Date.now();
  const title = meta.title || titleFromFilename(file.name);
  const book: BookRecord = {
    id: crypto.randomUUID(),
    title,
    author: meta.author,
    format: epub ? 'epub' : 'pdf',
    fileSize: file.size,
    addedAt: now,
    lastOpenedAt: now,
    coverDataUrl: meta.coverDataUrl,
    progress: { percentage: 0 },
  };
  await addBook(book, { data, name: file.name, type: file.type });
  return book;
}

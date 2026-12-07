/**
 * 2.6 Perch, main-thread side. This module, the worker and compromise are a dynamic import(): no
 * Perch byte is parsed until the first tap on the Owl button.
 */
import type { ChapterEntity, ExtractedEntity, PerchRequest, PerchResponse } from '../../workers/perchWorker';
import type { RecapBeat } from './recap';

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { resolve: (r: PerchResponse) => void; reject: (e: Error) => void }>();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../../workers/perchWorker.ts', import.meta.url), { type: 'module', name: 'perch' });
  worker.onmessage = (e: MessageEvent<PerchResponse>) => {
    const w = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (!w) return;
    if (e.data.type === 'error') w.reject(new Error(e.data.message));
    else w.resolve(e.data);
  };
  // a failed worker rejects everything waiting on it and is made again on the next request
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.reject(new Error(e.message || 'Perch worker failed'));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

function send(req: WithoutId<PerchRequest>): Promise<PerchResponse> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    getWorker().postMessage({ ...req, id });
  });
}

/** 2.6.1: the names of a chapter so far, surnames joined to full names (see `chapter` in the worker). */
export async function extractChapter(
  book: string,
  pages: Array<{ page: number; text: string }>,
  hints: string[],
): Promise<{ entities: ChapterEntity[]; recap: RecapBeat[] }> {
  const r = await send({ type: 'chapter', book, pages, hints });
  return r.type === 'chapter' ? { entities: r.entities, recap: r.recap } : { entities: [], recap: [] };
}

export async function extractPages(book: string, pages: Array<{ page: number; text: string }>) {
  const r = await send({ type: 'pages', book, pages });
  return r.type === 'pages' ? r.pages : [];
}

export type { ChapterEntity, ExtractedEntity, RecapBeat };

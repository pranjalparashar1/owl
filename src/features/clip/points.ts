import type { BookPoint } from '../../types';

/** Page boxes currently in the DOM (the reader keeps a window around the current page). */
const pageBoxes = () => [...document.querySelectorAll<HTMLElement>('.pdf-page[data-page]')];

/** The book point under a screen position (the nearest page if it falls between or beyond pages). */
export function pointAt(clientY: number): BookPoint | null {
  let best: { el: HTMLElement; r: DOMRect; d: number } | null = null;
  for (const el of pageBoxes()) {
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    const d = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
    if (!best || d < best.d) best = { el, r, d };
    if (d === 0) break;
  }
  if (!best) return null;
  return { page: Number(best.el.dataset.page), y: Math.min(1, Math.max(0, (clientY - best.r.top) / best.r.height)) };
}

/** Screen y of a book point, or ±Infinity when its page isn't mounted (above / below). */
export function clientYOf(p: BookPoint): number {
  const el = document.querySelector<HTMLElement>(`.pdf-page[data-page="${p.page}"]`);
  if (el) {
    const r = el.getBoundingClientRect();
    return r.top + p.y * r.height;
  }
  const first = Number(pageBoxes()[0]?.dataset.page ?? 0);
  return p.page < first ? -Infinity : Infinity;
}

export const comparePoints = (a: BookPoint, b: BookPoint) => a.page - b.page || a.y - b.y;

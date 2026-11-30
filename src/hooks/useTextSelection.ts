import { useSyncExternalStore } from 'react';

/** One selection store for the whole app, fed by the main document (the PDF text layer). */
export interface SelectionState {
  text: string; // normalized, 1..80 chars, or '' when nothing short enough to look up is selected
  /** Something is selected, at any length (a whole passage still offers Clip). */
  any: boolean;
}

const MAX_CHARS = 80;
const HIDE_DELAY = 350; // keep the pill alive briefly so a tap that collapses the selection still lands

let state: SelectionState = { text: '', any: false };
const listeners = new Set<() => void>();
let hideTimer: number | undefined;
let readTimer: number | undefined;

function emit(next: SelectionState) {
  if (next.text === state.text && next.any === state.any) return;
  state = next;
  listeners.forEach((l) => l());
}

function readSelection() {
  const sel = document.getSelection();
  const raw = sel && !sel.isCollapsed ? sel.toString().replace(/\u00ad/g, '') : ''; // Spread's soft hyphens
  const text = raw.replace(/\s+/g, ' ').trim();
  window.clearTimeout(hideTimer);
  if (text && text.length <= MAX_CHARS) emit({ text, any: true });
  else if (text) emit({ text: '', any: true });
  else hideTimer = window.setTimeout(() => emit({ text: '', any: false }), HIDE_DELAY);
}

function schedule() {
  window.clearTimeout(readTimer);
  readTimer = window.setTimeout(readSelection, 120);
}

/** Clears the current selection (and with it iOS's native callout bar). */
export function clearTextSelection() {
  try {
    document.getSelection()?.removeAllRanges();
  } catch {
    /* ignore */
  }
  window.clearTimeout(hideTimer);
  emit({ text: '', any: false });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useTextSelection(): SelectionState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}

if (typeof document !== 'undefined') {
  document.addEventListener('selectionchange', schedule);
  document.addEventListener('touchend', schedule, { passive: true });
  document.addEventListener('mouseup', schedule);
  document.addEventListener('keyup', schedule);
}

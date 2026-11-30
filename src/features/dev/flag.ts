/**
 * Developer mode's switch (2.1.2). Kept in localStorage, not IndexedDB (no schema change), and
 * this file is all that ships in the main chunk: the tools load only once the flag is on.
 */
const KEY = 'owl.dev';

export function devOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function setDev(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, localStorage.getItem(KEY) ?? '{}');
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: dev mode lasts this session */
  }
}

export function loadDev() {
  return import('./DevMode').then((m) => m.mountDev());
}

/** The version label's taps: 7 in a row (each within 1.5 s of the last) turn developer mode on. */
export const UNLOCK_TAPS = 7;
export function countTap(state: { n: number; t: number }, now: number) {
  state.n = now - state.t < 1500 ? state.n + 1 : 1;
  state.t = now;
  return UNLOCK_TAPS - state.n; // taps to go
}

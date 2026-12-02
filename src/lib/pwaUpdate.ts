import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';

/**
 * Service-worker updates wait for the reader's OK instead of reloading under them: when a new
 * version has installed, `useUpdateAvailable()` turns true and `applyUpdate()` activates it
 * and reloads. Checks run on start, every few minutes while the app is on screen, when a book
 * opens or closes, when the network comes back, and a few seconds after the app comes back to
 * the foreground (iOS Home Screen apps are resumed, not relaunched).
 *
 * 2.2.9.11: the pill follows the registration's own state (`reg.waiting`), read after every
 * check and on every worker state change, instead of workbox-window's `waiting` events. Those
 * missed two cases (Learnings rule 41): an update the browser started itself before Owl's script
 * registered (WebKit's soft update at launch, while the 6 MB precache downloads) installed
 * unseen, so the pill only came after a close and reopen; and workbox stops listening after the
 * first update it calls "external", so a third release in one session never showed.
 */
let available = false;
const listeners = new Set<() => void>();
let reg: ServiceWorkerRegistration | null = null;
/** The waiting worker the reader closed the pill on: the pill comes back only for a newer one. */
let dismissed: ServiceWorker | null = null;
/** 2.1.3.10: was hourly, so a release landing while someone kept reading (never leaving the app)
 * stayed hidden for up to an hour. A check fetches only sw.js (a few KB) when nothing changed. */
const CHECK_EVERY_MS = 5 * 60 * 1000;
/** Book opens and closes check too, but not more than once a minute. */
const MIN_GAP_MS = 60 * 1000;

function setAvailable(next: boolean) {
  if (next === available) return;
  available = next;
  listeners.forEach((l) => l());
}

/** An installed new version is one waiting behind an active one (the very first install has
 * nothing to update from, and activates straight away). */
function sync() {
  const waiting = reg?.waiting ?? null;
  setAvailable(!!waiting && !!reg?.active && waiting !== dismissed);
}

function watch(sw: ServiceWorker | null) {
  sw?.addEventListener('statechange', sync);
}

/** Follow a registration: every worker that starts installing, whoever started it, re-reads the
 * state as it moves on. Listeners go on each registration object once. */
const followed = new WeakSet<ServiceWorkerRegistration>();
function follow(r: ServiceWorkerRegistration | undefined) {
  if (!r) return;
  reg = r;
  if (!followed.has(r)) {
    followed.add(r);
    r.addEventListener('updatefound', () => watch(r.installing));
    watch(r.installing); // an install already running (WebKit's own update at launch)
  }
  sync();
}

let last = 0;
function check(throttle = false) {
  sync();
  // hidden: iOS may freeze the app mid-fetch; the return-to-foreground check covers it
  if (!reg || document.visibilityState !== 'visible' || (throttle && Date.now() - last < MIN_GAP_MS)) return;
  last = Date.now();
  reg.update().then(sync, () => {});
}

export function initPwaUpdates() {
  // tests (a WebDriver-controlled browser, where service workers are blocked) ask for the toast
  if (navigator.webdriver) window.addEventListener('owl:test-update', () => setAvailable(true));
  if (!('serviceWorker' in navigator)) return;
  // The existing registration right away: register() below can wait seconds behind an update
  // that is already installing, and the pill should show the moment that update is ready.
  navigator.serviceWorker.getRegistration().then(follow, () => {});
  registerSW({ immediate: true, onRegisteredSW: (_url, r) => follow(r) });
  last = Date.now();
  setInterval(check, CHECK_EVERY_MS);
  window.addEventListener('hashchange', () => check(true));
  window.addEventListener('online', () => check());
  // 2.1.2.3: a few seconds after coming back, not in the same moment iOS resumes the app
  // (WebKit's resume and a service-worker update racing is one known way a Home Screen app hangs)
  let soon = 0;
  document.addEventListener('visibilitychange', () => {
    window.clearTimeout(soon);
    if (document.visibilityState === 'visible') {
      sync();
      soon = window.setTimeout(check, 4000);
    }
  });
}

/** 2.0.3.7: set just before an update reloads, so the new version paints the "updating" screen
 * first and the reload never flashes. Holds which screen was showing. */
const FLAG = 'owl.updating';
/** The version as people say it: package.json's "2.0.3-8" is Owl 2.0.3.8. */
export const VERSION = __APP_VERSION__.replace('-', '.');

export type UpdateScreen = 'library' | 'reader';

export function applyUpdate(screen: UpdateScreen) {
  try {
    // localStorage (2.0.3.8): it survives however iOS reloads a Home Screen app
    localStorage.setItem(FLAG, JSON.stringify({ at: Date.now(), screen }));
  } catch {
    /* storage unavailable: the update still runs, just without the arrival screen */
  }
  const waiting = reg?.waiting;
  if (!waiting) return location.reload();
  // the new worker takes over, then the page reloads onto it; if it never does, reload anyway
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  window.setTimeout(() => location.reload(), 3000);
  waiting.postMessage({ type: 'SKIP_WAITING' });
}

/** The screen an update just reloaded from, once (the flag is cleared as it's read). */
export function takeUpdateArrival(): UpdateScreen | null {
  try {
    // 2.0.3.7 kept it in sessionStorage
    const raw = localStorage.getItem(FLAG) ?? sessionStorage.getItem(FLAG);
    localStorage.removeItem(FLAG);
    sessionStorage.removeItem(FLAG);
    if (!raw) return null;
    const { at, screen } = JSON.parse(raw) as { at: number; screen: UpdateScreen };
    return Date.now() - at < 15_000 && (screen === 'library' || screen === 'reader') ? screen : null;
  } catch {
    return null;
  }
}

export function dismissUpdate() {
  dismissed = reg?.waiting ?? null;
  setAvailable(false);
}

export function useUpdateAvailable() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => available,
    () => false,
  );
}

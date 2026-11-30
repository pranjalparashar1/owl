import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';

/**
 * Service-worker updates wait for the reader's OK instead of reloading under them: when a new
 * version has installed, `useUpdateAvailable()` turns true and `applyUpdate()` activates it
 * and reloads. Checks run on start, every hour, and whenever the app comes back to the
 * foreground (iOS Home Screen apps are resumed, not relaunched, so a stale worker could
 * otherwise linger for days).
 */
let available = false;
const listeners = new Set<() => void>();
let update: ((reload?: boolean) => Promise<void>) | null = null;
/** 2.0.3.8: the pill shown on request (tap the version under the library), to see the update
 * animation without waiting for a release. Its Update reloads the same version. */
let preview = false;

function announce() {
  available = true;
  listeners.forEach((l) => l());
}

export function initPwaUpdates() {
  // tests (a WebDriver-controlled browser, where service workers are blocked) ask for the toast
  if (navigator.webdriver) window.addEventListener('owl:test-update', announce);
  update = registerSW({
    immediate: true,
    onNeedRefresh() {
      preview = false; // a real update: Update must activate it
      announce();
    },
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      const check = () => reg.update().catch(() => {});
      setInterval(check, 60 * 60 * 1000);
      // 2.1.2.3: a few seconds after coming back, not in the same moment iOS resumes the app
      // (WebKit's resume and a service-worker update racing is one known way a Home Screen app hangs)
      let soon = 0;
      document.addEventListener('visibilitychange', () => {
        window.clearTimeout(soon);
        if (document.visibilityState === 'visible') soon = window.setTimeout(check, 4000);
      });
    },
  });
}

/** 2.0.3.7: set just before an update reloads, so the new version paints the "updating" screen
 * first and the reload never flashes. Holds which screen was showing. */
const FLAG = 'owl.updating';
/** The version as people say it: package.json's "2.0.3-8" is Owl 2.0.3.8. */
export const VERSION = __APP_VERSION__.replace('-', '.');

export function previewUpdate() {
  preview = true;
  announce();
}
export type UpdateScreen = 'library' | 'reader';

export function applyUpdate(screen: UpdateScreen) {
  try {
    // localStorage (2.0.3.8): it survives however iOS reloads a Home Screen app
    localStorage.setItem(FLAG, JSON.stringify({ at: Date.now(), screen }));
  } catch {
    /* storage unavailable: the update still runs, just without the arrival screen */
  }
  if (preview || !update) return location.reload();
  // the worker reloads the page once it takes over; if it never does, reload anyway
  window.setTimeout(() => location.reload(), 3000);
  return update(true);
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
  available = false;
  preview = false;
  listeners.forEach((l) => l());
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

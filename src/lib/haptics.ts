/**
 * 2.2: haptics on the web. iOS Safari has no `navigator.vibrate`, but since iOS 17.4 an
 * `<input type="checkbox" switch>` is a real UISwitch, and toggling it plays the system's own
 * light tick. A hidden one is clicked through its label for each tap. Android and others use
 * `navigator.vibrate`; anywhere with neither, nothing happens (and nothing breaks).
 *
 * WebKit may only play it inside a user gesture (a touch handler); timers and animation frames
 * are best effort. Ticks closer than MIN_GAP_MS are dropped: iOS merges them anyway.
 */
export type Haptic = 'tick' | 'hold' | 'snap' | 'edge';

const MIN_GAP_MS = 45;
const VIBRATE: Record<Haptic, number | number[]> = { tick: 6, hold: 14, snap: 10, edge: [10, 40, 10] };

let label: HTMLLabelElement | null = null;
let last = 0;

function iosSwitch(): HTMLLabelElement | null {
  if (label?.isConnected) return label;
  if (typeof document === 'undefined') return null;
  const l = document.createElement('label');
  l.setAttribute('aria-hidden', 'true');
  l.style.display = 'none';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  l.appendChild(input);
  document.body.appendChild(l);
  label = l;
  return l;
}

const canVibrate = () => typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

export function haptic(kind: Haptic = 'tick') {
  const now = performance.now();
  if (kind === 'tick' && now - last < MIN_GAP_MS) return;
  last = now;
  try {
    if (canVibrate()) {
      navigator.vibrate(VIBRATE[kind]);
      return;
    }
    const l = iosSwitch();
    l?.click();
    // a double tap reads as the heavier "edge" bump (the book's first or last page)
    if (kind === 'edge') window.setTimeout(() => l?.click(), 70);
  } catch {
    /* no haptics here */
  }
}

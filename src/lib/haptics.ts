/**
 * 2.2: haptics from script. Only Android and others with `navigator.vibrate` get one here.
 *
 * iOS has no vibration call. 2.2.0 to 2.2.2 also clicked a hidden `<input switch>` from script;
 * WebKit plays the switch's tick only for the user's own activation, so on the phone it fired at
 * random points (whenever a call happened to land inside a touch's activation) and never on cue.
 * 2.2.3 dropped it: iOS ticks come only from a real switch under the finger (`HapticSwitch`).
 */
export type Haptic = 'tick' | 'hold' | 'snap' | 'edge';

const MIN_GAP_MS = 45;
const VIBRATE: Record<Haptic, number | number[]> = { tick: 6, hold: 14, snap: 10, edge: [10, 40, 10] };

let last = 0;

export function haptic(kind: Haptic = 'tick') {
  const now = performance.now();
  if (kind === 'tick' && now - last < MIN_GAP_MS) return;
  last = now;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(VIBRATE[kind]);
  } catch {
    /* no haptics here */
  }
}

/**
 * Labels (2.1.2): taps become a scanner. Capture-phase listeners on window run before React's
 * root and every element's own listeners, and stop the event there, so a tap names the part
 * under it instead of pressing it. Touch listeners stay passive (Learnings rule 2): scrolling
 * still works, so parts further down can be reached. The owl and its menu are left alone.
 */
import { inDev } from './measure';

export function startScanner(onScan: (el: Element, x: number, y: number) => void) {
  let down: { x: number; y: number; t: number } | null = null;
  const isTap = (x: number, y: number) => !!down && Math.hypot(x - down.x, y - down.y) < 10 && performance.now() - down.t < 900;

  const stop = (e: Event) => {
    if (inDev(e.target)) return false;
    e.stopImmediatePropagation();
    return true;
  };
  const swallow = (e: Event) => {
    if (stop(e) && e.cancelable) e.preventDefault();
  };
  const onDown = (e: PointerEvent) => {
    if (!stop(e) || !e.isPrimary) return;
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
  };
  const onUp = (e: PointerEvent) => {
    if (!stop(e) || !e.isPrimary) return;
    if (isTap(e.clientX, e.clientY)) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (el && !inDev(el)) onScan(el, e.clientX, e.clientY);
    }
  };
  // a tap's touchend is cancelled so iOS sends no mouse events, click or focus after it
  const onTouchEnd = (e: TouchEvent) => {
    if (!stop(e)) return;
    const t = e.changedTouches[0];
    if (t && down && isTap(t.clientX, t.clientY) && e.cancelable) e.preventDefault();
  };

  const passive = { capture: true, passive: true } as const;
  const active = { capture: true, passive: false } as const;
  const touchOnly = (e: Event) => void stop(e);
  // input/change: iOS still moves a range input's thumb natively on a tap (the scrubber), so the
  // app mustn't hear about it
  const swallowed = [
    'click',
    'dblclick',
    'auxclick',
    'contextmenu',
    'mousedown',
    'mouseup',
    'selectstart',
    'dragstart',
    'input',
    'change',
    'submit',
  ] as const;

  window.addEventListener('pointerdown', onDown, active);
  window.addEventListener('pointerup', onUp, active);
  window.addEventListener('pointermove', touchOnly, passive);
  window.addEventListener('pointercancel', touchOnly, passive);
  window.addEventListener('touchstart', touchOnly, passive);
  window.addEventListener('touchmove', touchOnly, passive);
  window.addEventListener('touchend', onTouchEnd, active);
  swallowed.forEach((t) => window.addEventListener(t, swallow, active));
  document.documentElement.classList.add('owl-scanning');

  return () => {
    window.removeEventListener('pointerdown', onDown, active);
    window.removeEventListener('pointerup', onUp, active);
    window.removeEventListener('pointermove', touchOnly, passive);
    window.removeEventListener('pointercancel', touchOnly, passive);
    window.removeEventListener('touchstart', touchOnly, passive);
    window.removeEventListener('touchmove', touchOnly, passive);
    window.removeEventListener('touchend', onTouchEnd, active);
    swallowed.forEach((t) => window.removeEventListener(t, swallow, active));
    document.documentElement.classList.remove('owl-scanning');
  };
}

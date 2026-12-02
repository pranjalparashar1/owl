/**
 * 2.3 (pranjal: a haptic on every tap-and-hold): the tick when a long press catches, from the
 * control's own invisible switch (`HapticSwitch`), the way the folio's riffle does it (2.2.8).
 *
 * WebKit (`CheckboxSwitch::handleTouchEvent`) starts tracking a finger on a switch 200 ms into a
 * touch and flips it, with a tick and no user-gesture check, on a touchmove that puts the finger on
 * the thumb's other side. So once the hold catches, the switch is moved far to the finger's other
 * side (FAR px, past any start WebKit can have) and the next move flips it. A resting finger still
 * sends tiny moves, so it lands at once. Without any move there's no tick then: the release ticks
 * instead (WebKit's click for the changed state). Moves before the hold catches stay inside the
 * switch's 40% dead zone (a press that moves 10 px isn't a hold), so they never tick.
 */
const FAR = 400;
const W = 80;
const H = 40;

export function holdTick(hx: HTMLInputElement) {
  let armed = false;
  let flipped = false;
  let on = false; // the switch's visual state, as WebKit sees it
  const start = () => {
    armed = false;
    flipped = false;
    on = hx.checked;
  };
  const move = (e: TouchEvent) => {
    const t = e.touches[0];
    const host = hx.offsetParent;
    if (!armed || !t || !host) return;
    if (!flipped) {
      flipped = true; // the first move after the hold: flip, and stay on that side after
      on = !on;
    }
    const r = host.getBoundingClientRect();
    // off: the finger far left of the box (the thumb's side); on: far right of it
    const left = t.clientX - r.left + (on ? -FAR - W : FAR);
    const top = t.clientY - r.top - H / 2;
    Object.assign(hx.style, { inset: 'auto', left: `${left}px`, top: `${top}px`, width: `${W}px`, height: `${H}px` });
    void hx.offsetLeft; // laid out before WebKit reads the box for this move
  };
  const end = () => {
    armed = false;
    hx.removeAttribute('style'); // back over the whole control for the next press
  };
  hx.addEventListener('touchstart', start, { passive: true });
  hx.addEventListener('touchmove', move, { passive: true });
  hx.addEventListener('touchend', end, { passive: true });
  hx.addEventListener('touchcancel', end, { passive: true });
  return {
    /** The hold caught: tick on the next move. */
    arm: () => {
      armed = true;
    },
    dispose: () => {
      hx.removeEventListener('touchstart', start);
      hx.removeEventListener('touchmove', move);
      hx.removeEventListener('touchend', end);
      hx.removeEventListener('touchcancel', end);
    },
  };
}

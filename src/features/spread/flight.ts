/**
 * 2.7.1 (pranjal: the pinch into the gallery stuttered; "use the phone's graphics engine"). Everything
 * that moves between Spread and its gallery moves here: Web Animations of `transform` and `opacity`
 * only, on an element that is already a layer (`will-change`), so the phone's GPU draws every frame
 * from pictures it already has. Nothing is laid out or painted while it moves (Learnings 55).
 *
 * A position is a `Box`: moved by (x, y), then scaled by s, about the element's top left corner
 * (`transform-origin: 0 0`, set before the motion starts).
 */
export type Box = { x: number; y: number; s: number };

export const HOME: Box = { x: 0, y: 0, s: 1 };
/** `--ease-ios` (index.css), which an animation can't read from a variable */
export const EASE_IOS = 'cubic-bezier(0.32, 0.72, 0, 1)';

export const transformOf = (b: Box) => `translate3d(${b.x.toFixed(2)}px, ${b.y.toFixed(2)}px, 0) scale(${b.s.toFixed(4)})`;

/** Scaled by k about the point (ox, oy), as two fingers closing over it draw a page back. */
export const scaledAbout = (ox: number, oy: number, k: number): Box => ({ x: ox * (1 - k), y: oy * (1 - k), s: k });

/** A w × h page made small enough to sit whole in `r` (same coordinates as the page), centred. */
export function fitInto(w: number, h: number, r: { left: number; top: number; width: number; height: number }): Box {
  const s = Math.min(r.width / w, r.height / h);
  return { x: r.left + (r.width - w * s) / 2, y: r.top + (r.height - h * s) / 2, s };
}

/** Resolves when the animation ends, is cancelled or replaced (never rejects). */
const ended = (a: Animation) =>
  a.finished.then(
    () => undefined,
    () => undefined,
  );

/**
 * One element moved on the GPU. Each move starts where the last one was headed, so moves chain
 * without a jump; the element's own style is never touched (cancel and it's back where CSS has it).
 */
export class Mover {
  /** where the element is headed (or is) */
  box: Box = HOME;
  private move: Animation | null = null;
  private fadeAnim: Animation | null = null;
  private stepped = 0;

  constructor(readonly el: HTMLElement) {}

  /**
   * A step under the fingers. iOS runs a pinch's events at 60 Hz, so each step glides there
   * linearly over the time since the last one (8–34 ms) and the compositor fills in the display's
   * frames between (120 Hz on ProMotion), as Classic's pinch does (Learnings 18).
   */
  step(b: Box, now: number) {
    const dt = this.stepped ? Math.min(34, Math.max(8, now - this.stepped)) : 0;
    this.stepped = now;
    this.go(b, dt, 'linear');
  }

  /** A timed move from where it's headed now. */
  to(b: Box, ms: number, easing = EASE_IOS): Promise<void> {
    this.stepped = 0;
    return ended(this.go(b, ms, easing));
  }

  /** Jumps to `b` at once (still on the compositor: no style is written). */
  set(b: Box) {
    this.stepped = 0;
    this.go(b, 0, 'linear');
  }

  /** Opacity from `from` to `to`; held there once it ends. */
  fade(from: number, to: number, ms: number, opts: { delay?: number; easing?: string } = {}): Promise<void> {
    const a = this.el.animate([{ opacity: from }, { opacity: to }], {
      duration: ms,
      delay: opts.delay ?? 0,
      easing: opts.easing ?? 'linear',
      fill: 'both',
    });
    this.fadeAnim?.cancel();
    this.fadeAnim = a;
    return ended(a);
  }

  /** Every animation off: the element is where its own style puts it. */
  clear() {
    this.move?.cancel();
    this.fadeAnim?.cancel();
    this.move = this.fadeAnim = null;
    this.box = HOME;
    this.stepped = 0;
  }

  private go(b: Box, ms: number, easing: string) {
    const a = this.el.animate([{ transform: transformOf(this.box) }, { transform: transformOf(b) }], {
      duration: ms,
      easing,
      fill: 'forwards',
    });
    // the new move is on before the old one goes, in the same frame: never a frame of neither
    this.move?.cancel();
    this.move = a;
    this.box = b;
    return a;
  }
}

/**
 * Borders (2.1.2): one canvas over everything, pointer-events none. Yellow is a part's hitbox,
 * red a tap target under 44 pt or two targets one finger can hit at once, carbon grey the
 * screen iOS keeps for itself. Redrawn only when something moved (scroll, resize, a DOM change,
 * a transition), and for 450 ms after, so sliding bars are followed.
 */
import { collectBoxes, inDev, insets } from './measure';

// the overlay's two colours are roles (--dev-hit, --dev-bad, docs/Design.md), read when it starts
let YELLOW = '#ffd60a';
let RED = '#ff453a';
const FONT = '600 10px -apple-system, system-ui, sans-serif';

function carbon(ctx: CanvasRenderingContext2D, dpr: number) {
  // a twill weave: 4 pt blocks, each lit from a different side, offset one block a row
  const b = Math.round(4 * dpr);
  const c = document.createElement('canvas');
  c.width = c.height = b * 4;
  const g = c.getContext('2d')!;
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      const along = (x + y) % 4 < 2;
      const grad = along ? g.createLinearGradient(x * b, 0, (x + 1) * b, 0) : g.createLinearGradient(0, y * b, 0, (y + 1) * b);
      grad.addColorStop(0, '#3c3c3e');
      grad.addColorStop(0.5, '#2a2a2c');
      grad.addColorStop(1, '#161617');
      g.fillStyle = grad;
      g.fillRect(x * b, y * b, b, b);
    }
  const p = ctx.createPattern(c, 'repeat')!;
  p.setTransform(new DOMMatrix().scale(1 / dpr));
  return p;
}

function hatch(ctx: CanvasRenderingContext2D, dpr: number, colour: string) {
  const s = Math.round(6 * dpr);
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  g.strokeStyle = colour;
  g.lineWidth = dpr;
  g.beginPath();
  g.moveTo(0, s);
  g.lineTo(s, 0);
  g.stroke();
  const p = ctx.createPattern(c, 'repeat')!;
  p.setTransform(new DOMMatrix().scale(1 / dpr));
  return p;
}

function tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, colour: string) {
  ctx.font = FONT;
  const w = ctx.measureText(text).width + 6;
  ctx.fillStyle = 'rgb(0 0 0 / 0.75)';
  ctx.fillRect(x, y, w, 13);
  ctx.fillStyle = colour;
  ctx.fillText(text, x + 3, y + 10);
}

export function startBorders(host: HTMLElement) {
  const css = getComputedStyle(document.documentElement);
  YELLOW = css.getPropertyValue('--dev-hit').trim() || YELLOW;
  RED = css.getPropertyValue('--dev-bad').trim() || RED;
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none';
  host.prepend(canvas);
  const ctx = canvas.getContext('2d')!;
  let patterns: { dpr: number; carbon: CanvasPattern; blur: CanvasPattern; red: CanvasPattern } | null = null;

  function draw() {
    const dpr = devicePixelRatio || 1;
    const vw = innerWidth;
    const vh = innerHeight;
    if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
    }
    if (patterns?.dpr !== dpr)
      patterns = { dpr, carbon: carbon(ctx, dpr), blur: hatch(ctx, dpr, 'rgb(160 160 165 / 0.55)'), red: hatch(ctx, dpr, RED) };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);

    const { boxes, overlaps } = collectBoxes();
    for (const b of boxes) {
      const { r } = b;
      ctx.setLineDash(b.target ? [] : [4, 3]);
      ctx.lineWidth = b.target && !b.big ? 1.5 : 1;
      ctx.strokeStyle = b.small ? RED : YELLOW;
      ctx.globalAlpha = b.target ? 1 : 0.6;
      ctx.strokeRect(r.left + 0.75, r.top + 0.75, r.width - 1.5, r.height - 1.5);
      ctx.globalAlpha = 1;
      if (b.small) tag(ctx, `${Math.round(r.width)}×${Math.round(r.height)}`, r.left + 1, r.top + 1, RED);
    }
    ctx.setLineDash([]);
    ctx.fillStyle = patterns.red;
    for (const o of overlaps) ctx.fillRect(o.left, o.top, o.width, o.height);

    // what iOS keeps: the insets, live (they move with rotation), and the blur under the clock
    const i = insets();
    ctx.fillStyle = patterns.carbon;
    if (i.top) ctx.fillRect(0, 0, vw, i.top);
    if (i.bottom) ctx.fillRect(0, vh - i.bottom, vw, i.bottom);
    if (i.left) ctx.fillRect(0, i.top, i.left, vh - i.top - i.bottom);
    if (i.right) ctx.fillRect(vw - i.right, i.top, i.right, vh - i.top - i.bottom);
    if (i.top) {
      // Learnings 28: iOS 26 blurs to about 1.45 × the top inset
      const blur = Math.round(i.top * 1.45);
      ctx.fillStyle = patterns.blur;
      ctx.fillRect(i.left, i.top, vw - i.left - i.right, blur - i.top);
      tag(ctx, `status bar ${i.top} · edge blur to ${blur}`, i.left + 6, i.top + 2, YELLOW);
    }
    if (i.bottom) tag(ctx, `home indicator ${i.bottom}`, i.left + 6, vh - i.bottom + 2, YELLOW);
    if (i.left) tag(ctx, `${i.left}`, 4, vh / 2, YELLOW);
    if (i.right) tag(ctx, `${i.right}`, vw - i.right + 4, vh / 2, YELLOW);
  }

  let raf = 0;
  let until = 0;
  const loop = () => {
    draw();
    raf = performance.now() < until ? requestAnimationFrame(loop) : 0;
  };
  const schedule = () => {
    until = performance.now() + 450;
    if (!raf) raf = requestAnimationFrame(loop);
  };
  const opts = { capture: true, passive: true } as const;
  const events = ['scroll', 'resize', 'transitionend', 'animationend', 'pointerup', 'touchend'] as const;
  events.forEach((e) => window.addEventListener(e, schedule, opts));
  visualViewport?.addEventListener('resize', schedule);
  const mo = new MutationObserver((list) => {
    if (list.some((m) => !inDev(m.target))) schedule();
  });
  mo.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'inert'],
  });
  schedule();

  return () => {
    cancelAnimationFrame(raf);
    events.forEach((e) => window.removeEventListener(e, schedule, opts));
    visualViewport?.removeEventListener('resize', schedule);
    mo.disconnect();
    canvas.width = 0; // Learnings W9: a dropped canvas still holds its memory until collected
    canvas.remove();
  };
}

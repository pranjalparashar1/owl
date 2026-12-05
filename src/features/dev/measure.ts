/**
 * Developer mode's raw material (2.1.2), all read from the live page: part names from
 * docs/Glossary.md (bundled into this lazy chunk only), hitboxes from the real rects after
 * transforms, safe-area insets from env(), colour roles from the theme's own custom properties.
 */
import glossary from '../../../docs/Glossary.md?raw';
import { VERSION } from '../../lib/pwaUpdate';

export interface Part {
  name: string;
  what: string;
  code: string;
}

/** Plain name → row, and the CSS classes the Glossary names → plain name. */
export const PARTS = new Map<string, Part>();
const CLASS_PART = new Map<string, { name: string; at: number }>();
for (const line of glossary.split('## Renames')[0].split('\n')) {
  const cells = line
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim());
  if (cells.length !== 3 || /^-+$/.test(cells[0]) || cells[0] === 'Plain name') continue;
  const name = cells[0].replace(/\*\*/g, '');
  PARTS.set(name, { name, what: cells[1], code: cells[2].replace(/`/g, '') });
  // a class belongs to the row that names it earliest (`.pdf-page` is the Page, not the column)
  [...cells[2].matchAll(/`\.([a-zA-Z][\w-]*)/g)].forEach((m, at) => {
    const prev = CLASS_PART.get(m[1]);
    if (!prev || at < prev.at) CLASS_PART.set(m[1], { name, at });
  });
}
const CLASS_SELECTOR = [...CLASS_PART.keys()].map((c) => `.${CSS.escape(c)}`).join(',');

export const DEV_ROOT = 'owl-dev';
export const inDev = (n: EventTarget | null) => n instanceof Element && !!n.closest(`#${DEV_ROOT}`);

/** The named part an element belongs to: its own data-part or Glossary class, else its parent's. */
export function partOf(el: Element | null): { name: string; el: Element } | null {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.id === DEV_ROOT) return null;
    const p = (n as HTMLElement).dataset?.part;
    if (p) return { name: p, el: n };
    const name = classPart(n);
    if (name) {
      // the part's outer box: a page's text layer and canvas are the page
      let top = n;
      while (top.parentElement && classPart(top.parentElement) === name) top = top.parentElement;
      return { name, el: top };
    }
  }
  return null;
}
function classPart(n: Element) {
  for (const c of n.classList) {
    const hit = CLASS_PART.get(c);
    if (hit) return hit.name;
  }
  return null;
}

const NATIVE =
  'button,a[href],input:not([type=hidden]),select,textarea,label,summary,' +
  '[role=button],[role=slider],[role=tab],[role=menuitem],[role=option],[role=radio],[role=switch],[role=checkbox],[role=link]';
const HANDLERS = ['onClick', 'onPointerDown', 'onPointerUp', 'onTouchStart', 'onTouchEnd', 'onMouseDown', 'onContextMenu'];

/** Something a tap does something to: a native control, or an element React gave a tap handler. */
export function isTarget(el: Element): boolean {
  if (el.matches(NATIVE)) return true;
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  const props = key ? (el as unknown as Record<string, Record<string, unknown>>)[key] : null;
  return !!props && HANDLERS.some((h) => typeof props[h] === 'function');
}

/** The tap target an element sits in (itself, or the control around it). */
export function targetOf(el: Element): Element | null {
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) if (isTarget(n)) return n;
  return null;
}

const visible = (el: Element) =>
  'checkVisibility' in el ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;

export interface Box {
  el: Element;
  r: DOMRect;
  name: string | null;
  target: boolean;
  /** under 44 pt on a side (CSS px are iOS points) */
  small: boolean;
  /** covers most of the screen: a scrim, the page column */
  big: boolean;
}

/** Every named part and tap target the finger can reach right now, with its real rect. */
export function collectBoxes(): { boxes: Box[]; overlaps: DOMRect[] } {
  const vw = innerWidth;
  const vh = innerHeight;
  const boxes: Box[] = [];
  const seen = new Set<Element>();
  for (const el of document.body.querySelectorAll(`${NATIVE},[data-part],${CLASS_SELECTOR}`)) {
    if (seen.has(el) || inDev(el)) continue;
    seen.add(el);
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
    if (!visible(el) || el.closest('[inert]')) continue;
    const target = isTarget(el) && getComputedStyle(el).pointerEvents !== 'none';
    // covered (by a scrim, a sheet)? hit-test the middle of its visible part
    const x = (Math.max(r.left, 0) + Math.min(r.right, vw)) / 2;
    const y = (Math.max(r.top, 0) + Math.min(r.bottom, vh)) / 2;
    const hit = document.elementFromPoint(x, y);
    if (hit && !inDev(hit) && !el.contains(hit) && !hit.contains(el)) continue;
    const big = r.width * r.height > vw * vh * 0.4;
    boxes.push({
      el,
      r,
      name: partOf(el)?.name ?? null,
      target,
      small: target && !big && (r.width < 43.5 || r.height < 43.5),
      big,
    });
  }
  // two small targets one finger could hit at once (a container and its button don't count)
  const overlaps: DOMRect[] = [];
  const small = boxes.filter((b) => b.target && !b.big);
  for (let i = 0; i < small.length; i++)
    for (let j = i + 1; j < small.length; j++) {
      const a = small[i];
      const b = small[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const l = Math.max(a.r.left, b.r.left);
      const t = Math.max(a.r.top, b.r.top);
      const w = Math.min(a.r.right, b.r.right) - l;
      const h = Math.min(a.r.bottom, b.r.bottom) - t;
      if (w > 1 && h > 1) overlaps.push(new DOMRect(l, t, w, h));
    }
  return { boxes, overlaps };
}

let probe: HTMLElement | null = null;
/** Live safe-area insets in pt, from env() (they change with rotation, Learnings W12). */
export function insets() {
  if (!probe) {
    probe = document.createElement('div');
    probe.className = 'dev-insets';
    document.getElementById(DEV_ROOT)?.appendChild(probe);
  }
  const cs = getComputedStyle(probe);
  return {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
}

/** The theme's colour roles: every custom property on :root that resolves to a colour. */
function roleNames(): string[] {
  const out = new Set<string>();
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    const walk = (list: CSSRuleList) => {
      for (const r of list) {
        if (r instanceof CSSStyleRule && r.selectorText.includes(':root')) {
          for (const p of r.style) if (p.startsWith('--')) out.add(p);
        } else if ('cssRules' in r) walk((r as CSSGroupingRule).cssRules);
      }
    };
    walk(rules);
  }
  return [...out];
}

/** Roles in the order the Glossary lists them (chrome first), so `--fg` is named before an alias. */
const ROLE_ORDER = [...new Set([...glossary.split('## Colour roles')[1].matchAll(/`(--[\w-]+)`/g)].map((m) => m[1]))];
const rank = (n: string) => ROLE_ORDER.indexOf(n) + 1 || 99;

const SENTINEL = 'rgb(1, 2, 3)';
/** Names the colour roles an element's text and background resolve to, in its own context. */
export function rolesOf(el: Element): { text: string; bg: string } {
  const host = el instanceof HTMLInputElement || !el.parentElement ? el.parentElement! : el;
  const wrap = document.createElement('div');
  wrap.style.cssText = `position:absolute;visibility:hidden;color:${SENTINEL}`;
  const probes = roleNames().map((name) => {
    const p = document.createElement('i');
    p.style.color = `var(${name})`;
    wrap.appendChild(p);
    return { name, p };
  });
  host.appendChild(wrap);
  const byColour = new Map<string, string[]>();
  for (const { name, p } of probes) {
    const c = getComputedStyle(p).color;
    if (c === SENTINEL) continue; // not a colour (a curve, a shadow, a size)
    byColour.set(c, [...(byColour.get(c) ?? []), name]);
  }
  wrap.remove();
  const name = (c: string) =>
    byColour
      .get(c)
      ?.sort((a, b) => rank(a) - rank(b))
      .slice(0, 2)
      .join(' = ') ?? `${c} (no role)`;
  const cs = getComputedStyle(el);
  // the background is what it sits on: its own, or the first opaque one behind it
  let bg = '';
  for (let n: Element | null = el; n; n = n.parentElement) {
    const b = getComputedStyle(n).backgroundColor;
    if (b !== 'rgba(0, 0, 0, 0)' && b !== 'transparent') {
      bg = (n === el ? '' : 'on ') + name(b);
      break;
    }
  }
  return { text: name(cs.color), bg };
}

export interface State {
  lines: Array<[string, string]>;
}

/** What's on screen, for the dev menu: all read from the DOM, the settings and the browser. */
export async function readState(): Promise<State> {
  const lines: Array<[string, string]> = [];
  let mode = 'classic';
  try {
    mode = JSON.parse(localStorage.getItem('owl.settings.v1') ?? '{}').readingMode ?? 'classic';
  } catch {
    /* defaults */
  }
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  lines.push(['Owl', `${VERSION} · ${cap(document.documentElement.dataset.theme ?? 'light')} · ${cap(mode)}`]);
  const zoom = document.querySelector('[data-part="Zoom stepper"][aria-label$="Default zoom"]')?.textContent;
  const size = document.querySelector('[data-part="Text size stepper"][aria-label$="Default size"]')?.textContent;
  const page = document.querySelector('[data-part="Scrubber"]')?.getAttribute('aria-valuetext');
  if (zoom || size) lines.push([zoom ? 'Zoom' : 'Text size', (zoom ?? size)!]);
  if (page) lines.push(['Page', page]);
  const i = insets();
  lines.push(['Safe area', `${i.top} · ${i.right} · ${i.bottom} · ${i.left} pt`]);
  const vv = window.visualViewport;
  lines.push([
    'Screen',
    `${screen.width}×${screen.height} · web view ${innerWidth}×${innerHeight}${
      vv && Math.round(vv.height) < innerHeight ? ` · visible ${Math.round(vv.height)}` : ''
    } · ${devicePixelRatio}×`,
  ]);
  const standalone =
    matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  // in portrait a Home Screen app's web view can stop short of the screen (Learnings 27)
  const outside = standalone ? Math.max(0, Math.max(screen.width, screen.height) - Math.max(innerWidth, innerHeight)) : 0;
  lines.push([
    'Display',
    `${standalone ? 'Home Screen app' : 'browser'}${outside ? ` · ${outside} pt outside the web view` : ''}`,
  ]);
  let sw = 'none';
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg)
      sw = reg.waiting
        ? 'update waiting'
        : reg.installing
          ? 'installing'
          : navigator.serviceWorker.controller
            ? 'active'
            : 'registered';
  } catch {
    /* no service worker here */
  }
  lines.push(['Service worker', sw]);
  return { lines };
}

import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = ({ size = 20, ...p }: P) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  // 2.0.2: SF Symbols at regular-to-semibold weight. 1.8 on a 24-unit box drew ~1.5 px lines at
  // 20 px, thinner than any iOS glyph, and read as faint on a phone.
  strokeWidth: 2.2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  ...p,
});

export const SearchIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-4.2-4.2" />
  </svg>
);
export const CloseIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
/** SF Symbols chevron.backward, semibold, like the iOS navigation bar's back button. */
export const BackIcon = (p: P) => (
  <svg {...base(p)} strokeWidth={2.9}>
    <path d="M15.5 4 7.5 12l8 8" />
  </svg>
);
/** SF Symbols chevron.down, small, for menus. */
export const ChevronDown = (p: P) => (
  <svg {...base(p)} strokeWidth={2.8}>
    <path d="m6 9.5 6 6 6-6" />
  </svg>
);
/** SF Symbols checkmark. */
export const CheckIcon = (p: P) => (
  <svg {...base(p)} strokeWidth={2.6}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);
/** SF Symbols gearshape. */
export const GearIcon = (p: P) => (
  <svg {...base(p)} strokeWidth={2.1}>
    <path d="M19.17 10.17L21.46 10.38L21.46 13.62L19.17 13.83L18.36 15.78L19.84 17.54L17.54 19.84L15.78 18.36L13.83 19.17L13.62 21.46L10.38 21.46L10.17 19.17L8.22 18.36L6.46 19.84L4.16 17.54L5.64 15.78L4.83 13.83L2.54 13.62L2.54 10.38L4.83 10.17L5.64 8.22L4.16 6.46L6.46 4.16L8.22 5.64L10.17 4.83L10.38 2.54L13.62 2.54L13.83 4.83L15.78 5.64L17.54 4.16L19.84 6.46L18.36 8.22Z" />
    <circle cx="12" cy="12" r="3.1" />
  </svg>
);
export const ChevronRight = (p: P) => (
  <svg {...base(p)} strokeWidth={2.6}>
    <path d="M9 5l7 7-7 7" />
  </svg>
);
export const PlusIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const MinusIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M5 12h14" />
  </svg>
);
export const MoreIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="6" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="18" cy="12" r="1.6" fill="currentColor" stroke="none" />
  </svg>
);
export const MapIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4Z" />
    <path d="M9 4v13M15 6.5v13" />
  </svg>
);
export const ExternalIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </svg>
);
export const TrashIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
  </svg>
);
export const CloudOffIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M3 3l18 18M8 7.5A5.5 5.5 0 0 1 17.4 10H18a4 4 0 0 1 2.3 7.3M17 19H7a4.5 4.5 0 0 1-1.4-8.8" />
  </svg>
);
export const RefreshIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M20 11a8 8 0 0 0-14.8-4M4 4v4h4M4 13a8 8 0 0 0 14.8 4M20 20v-4h-4" />
  </svg>
);

/** 2.7 Storage row (the 1.6 Storage button's database glyph) */
export const StorageIcon = (p: P) => (
  <svg {...base(p)}>
    <ellipse cx="12" cy="6" rx="7" ry="2.8" />
    <path d="M5 6v12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8" />
  </svg>
);
export const ScissorsIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="6.2" cy="6.5" r="2.7" />
    <circle cx="6.2" cy="17.5" r="2.7" />
    <path d="M8.5 8 20 18.2M8.5 16 20 5.8" />
  </svg>
);

/** 2.6: the Owl button (Perch), the Owl mark drawn as a line glyph, like the other bar icons. */
export const PerchIcon = (p: P) => (
  <svg {...base(p)} strokeWidth={2}>
    <path d="M3.6 3.2 7.8 6.4 12 4.4l4.2 2 4.2-3.2-.3 10.4c0 5-3.6 8.4-8.1 8.4s-8.1-3.4-8.1-8.4Z" />
    <circle cx="8.4" cy="11.4" r="2.4" />
    <circle cx="15.6" cy="11.4" r="2.4" />
    <path d="m10.9 15.2 1.1 1.9 1.1-1.9Z" fill="currentColor" />
  </svg>
);

export function OwlMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden>
      <rect width="512" height="512" rx="112" fill="#1c1917" />
      <path
        d="M136 150 L196 196 L256 168 L316 196 L376 150 L372 300 C372 372 320 420 256 420 C192 420 140 372 140 300 Z"
        fill="#e7dcc8"
      />
      <circle cx="200" cy="262" r="58" fill="#1c1917" />
      <circle cx="312" cy="262" r="58" fill="#1c1917" />
      <circle cx="200" cy="262" r="34" fill="#f59e0b" />
      <circle cx="312" cy="262" r="34" fill="#f59e0b" />
      <circle cx="208" cy="256" r="12" fill="#1c1917" />
      <circle cx="320" cy="256" r="12" fill="#1c1917" />
      <path d="M240 318 L272 318 L256 346 Z" fill="#f59e0b" />
    </svg>
  );
}

import type { ReactNode } from 'react';

// The storefront's line icons that an admin may name for a site element (a navigation rail entry,
// a footer trust bar item), drawn here so the admin picker shows the shape the buyer app draws.
// The shapes are copies of apps/web/src/icons/icon-paths.tsx (24 px grid, currentColor); a spec in
// the web app renders both and fails when they differ. The footer's `seal` is the certificate
// artwork (packages/ui seal-art), not a line icon.
export const SITE_ICON_KEYS = [
  'home',
  'tag',
  'bolt',
  'store',
  'book',
  'gift',
  'heart',
  'truck',
  'clock',
  'meals',
  'bakery',
  'dairy',
  'produce',
  'meat',
  'poultry',
  'pantry',
  'spices',
  'box',
  'leaf',
  'card',
  'chat',
  'repeat',
  'receipt',
  'lock',
  'mail',
  'info',
  'gps',
  'camera',
  'thumb-up',
  'spark',
] as const;

export type SiteIconKey = (typeof SITE_ICON_KEYS)[number];

const SHAPES = {
  home: (
    <>
      <path d="M4 11l8-7 8 7v9H4z" />
      <path d="M10 20v-6h4v6" />
    </>
  ),
  tag: (
    <>
      <path d="M3 12V4h8l9 9-8 8z" />
      <circle cx="7.5" cy="8.5" r="1.2" />
    </>
  ),
  bolt: (
    <>
      <path d="M13 3L5 14h6l-1 7 8-11h-6z" />
    </>
  ),
  store: (
    <>
      <path d="M5 9v11h14V9" />
      <path d="M3 9l1.5-5h15L21 9a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  book: (
    <>
      <path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />
      <path d="M5 17a3 3 0 0 1 3-3h10" />
    </>
  ),
  gift: (
    <>
      <rect x="4" y="9" width="16" height="4" />
      <path d="M5 13v7h14v-7M12 9v11" />
      <path d="M12 9C10 5 6 6 7 9c.5 1.5 3 1 5 0zM12 9c2-4 6-3 5 0-.5 1.5-3 1-5 0z" />
    </>
  ),
  heart: (
    <>
      <path d="M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.5A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z" />
    </>
  ),
  truck: (
    <>
      <path d="M3 6h11v10H3zM14 9h4l3 3v4h-7z" />
      <circle cx="7.5" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  meals: (
    <>
      <path d="M3 11h18a9 9 0 0 1-18 0z" />
      <path d="M8 7c0-2 2-2 2-4M13 7c0-2 2-2 2-4" />
    </>
  ),
  bakery: (
    <>
      <path d="M4 11a4 4 0 0 1 3-6h10a4 4 0 0 1 3 6v8H4z" />
      <path d="M9 10l1.5 2M13 10l1.5 2" />
    </>
  ),
  dairy: (
    <>
      <path d="M8 3h8l2 5v13H6V8z" />
      <path d="M6 8h12" />
    </>
  ),
  produce: (
    <>
      <path d="M12 7c-3-2-8 0-8 6 0 4 3 8 5 8 1 0 2-1 3-1s2 1 3 1c2 0 5-4 5-8 0-6-5-8-8-6z" />
      <path d="M12 7c0-2 1-3 3-4" />
    </>
  ),
  meat: (
    <>
      <path d="M5 12c0-4 4-7 8-6 4 1 6 4 5 8-1 4-5 5-8 4-3-1-5-3-5-6z" />
      <circle cx="12" cy="12" r="2.2" />
    </>
  ),
  poultry: (
    <>
      <circle cx="15" cy="9" r="5" />
      <path d="M11.5 12.5L6 18" />
      <circle cx="5" cy="19" r="1.6" />
    </>
  ),
  pantry: (
    <>
      <rect x="6" y="8" width="12" height="13" rx="2" />
      <rect x="8" y="4" width="8" height="4" rx="1" />
    </>
  ),
  spices: (
    <>
      <path d="M9 3h6v3H9z" />
      <path d="M8 6h8l1 15H7z" />
    </>
  ),
  box: (
    <>
      <path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z" />
      <path d="M3.5 7.5L12 12l8.5-4.5M12 12v9" />
    </>
  ),
  leaf: (
    <>
      <path d="M5 19c0-8 5-14 15-14 0 10-6 15-14 15" />
      <path d="M5 19c3-5 6-8 10-10" />
    </>
  ),
  card: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18M7 15h4" />
    </>
  ),
  chat: (
    <>
      <path d="M4 5h16v11H9l-5 4z" />
    </>
  ),
  repeat: (
    <>
      <path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.7" />
      <path d="M20 4v4.7h-4.7" />
      <path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.3" />
      <path d="M4 20v-4.7h4.7" />
    </>
  ),
  receipt: (
    <>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8h6M9 12h6" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 018 0v3" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.5" />
    </>
  ),
  gps: (
    <>
      <circle cx="12" cy="12" r="3.5" />
      <circle cx="12" cy="12" r="8" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  'thumb-up': (
    <>
      <path d="M7 11v9H4v-9zM7 11l4-8c1.5 0 2.5 1 2.2 2.6L12.7 9H19a2 2 0 0 1 2 2.3l-1 6A2 2 0 0 1 18 19H7" />
    </>
  ),
  spark: (
    <>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
      <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
    </>
  ),
} satisfies Record<SiteIconKey, ReactNode>;

/** True when a stored value names an icon of this list. */
export function isSiteIconKey(value: unknown): value is SiteIconKey {
  return typeof value === 'string' && Object.hasOwn(SHAPES, value);
}

/** The drawing of one icon, without its svg wrapper (the web spec compares it with the app's). */
export function siteIconShape(key: SiteIconKey): ReactNode {
  return SHAPES[key];
}

export interface SiteGlyphProps {
  readonly name: SiteIconKey;
  readonly className?: string;
}

/** One icon, decorative; the line style is attributes only, the size comes from the caller. */
export function SiteGlyph({ name, className }: SiteGlyphProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(className === undefined ? {} : { className })}
    >
      {SHAPES[name]}
    </svg>
  );
}

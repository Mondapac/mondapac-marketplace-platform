import type { ReactNode } from 'react';

// The icons a showcase head can carry (CMS > Showcases > Icon). One catalogue for both sides: the
// admin picker draws every shape here so the admin sees what the buyer will see, and the storefront
// draws the same data in its showcase head. The shapes are the storefront's line icons (24 px grid,
// currentColor), so what a buyer sees did not change. `flame`, `percent`, `star`, `new` and `brand`
// are the keys earlier showcases already store; they keep their drawing. The API keeps its own copy
// of the key list (apps/api/.../storefront/domain/showcases.ts); a test in the admin app compares
// the two files' lists, so add a key in both places.
export const SHOWCASE_ICON_KEYS = [
  'flame',
  'percent',
  'star',
  'new',
  'brand',
  'heart',
  'gift',
  'truck',
  'clock',
  'thumb-up',
  'seal',
  'box',
  'meals',
  'bakery',
  'dairy',
  'produce',
  'meat',
  'poultry',
  'pantry',
  'spices',
] as const;

export type ShowcaseIconKey = (typeof SHOWCASE_ICON_KEYS)[number];

const SHAPES = {
  flame: <path d="M13 3L5 14h6l-1 7 8-11h-6z" />,
  percent: (
    <>
      <path d="M3 12V4h8l9 9-8 8z" />
      <circle cx="7.5" cy="8.5" r="1.2" />
    </>
  ),
  star: (
    <>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
      <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
    </>
  ),
  new: (
    <>
      <path d="M5 19c0-8 5-14 15-14 0 10-6 15-14 15" />
      <path d="M5 19c3-5 6-8 10-10" />
    </>
  ),
  brand: (
    <>
      <path d="M5 9v11h14V9" />
      <path d="M3 9l1.5-5h15L21 9a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  heart: <path d="M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.5A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z" />,
  gift: (
    <>
      <rect x="4" y="9" width="16" height="4" />
      <path d="M5 13v7h14v-7M12 9v11" />
      <path d="M12 9C10 5 6 6 7 9c.5 1.5 3 1 5 0zM12 9c2-4 6-3 5 0-.5 1.5-3 1-5 0z" />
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
  'thumb-up': (
    <path d="M7 11v9H4v-9zM7 11l4-8c1.5 0 2.5 1 2.2 2.6L12.7 9H19a2 2 0 0 1 2 2.3l-1 6A2 2 0 0 1 18 19H7" />
  ),
  seal: (
    <>
      <path d="M12 3l2.2 1.6 2.7-.1.9 2.6 2.2 1.6-.8 2.6.8 2.6-2.2 1.6-.9 2.6-2.7-.1L12 21l-2.2-1.6-2.7.1-.9-2.6-2.2-1.6.8-2.6-.8-2.6 2.2-1.6.9-2.6 2.7.1z" />
      <path d="M8.8 12.2l2.2 2.2 4.2-4.4" />
    </>
  ),
  box: (
    <>
      <path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z" />
      <path d="M3.5 7.5L12 12l8.5-4.5M12 12v9" />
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
} satisfies Record<ShowcaseIconKey, ReactNode>;

/** True when a stored value names a catalogue icon (an unknown or retired name is not one). */
export function isShowcaseIconKey(value: unknown): value is ShowcaseIconKey {
  return typeof value === 'string' && Object.hasOwn(SHAPES, value);
}

export interface ShowcaseGlyphProps {
  readonly name: ShowcaseIconKey;
  readonly className?: string;
}

/**
 * One catalogue icon, decorative. The line style is set as attributes only, so a stylesheet (the
 * storefront's `.ico` class) can override it; the size comes from the caller's class.
 */
export function ShowcaseGlyph({ name, className }: ShowcaseGlyphProps) {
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

// The site logo of the buyer site (storefront settings, Logo tab; john 16 Dec 2026). Three slots:
// the main logo (header, and footer unless it has its own), a small square mark for the phone
// header, and an optional footer logo. Code only: no text of the logo is audited.

export const LOGO_SLOTS = ['main', 'mark', 'footer'] as const;
export type LogoSlot = (typeof LOGO_SLOTS)[number];

export function isLogoSlot(value: unknown): value is LogoSlot {
  return typeof value === 'string' && (LOGO_SLOTS as readonly string[]).includes(value);
}

/** The stored sizes: two heights for a wide logo (normal and dense screens), two squares for the mark. */
export const LOGO_SIZES = ['h40', 'h80', 'm32', 'm64'] as const;
export type LogoSize = (typeof LOGO_SIZES)[number];

export function isLogoSize(value: string): value is LogoSize {
  return (LOGO_SIZES as readonly string[]).includes(value);
}

/** The sizes a slot is stored in: `main` and `footer` are wide, `mark` is square. */
export const SLOT_SIZES: Readonly<Record<LogoSlot, readonly LogoSize[]>> = {
  main: ['h80', 'h40'],
  footer: ['h80', 'h40'],
  mark: ['m64', 'm32'],
};

/** The formats written: PNG as the fallback, never JPEG (a logo is transparent). */
export const LOGO_FORMATS = ['png', 'webp', 'avif'] as const;
export type LogoFormat = (typeof LOGO_FORMATS)[number];

export const LOGO_CONTENT_TYPE = {
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
} as const satisfies Record<LogoFormat, string>;

/** The largest accepted upload in bytes. */
export const MAX_LOGO_UPLOAD_BYTES = 2 * 1024 * 1024;
/** A logo must be at least this tall (a mark: this wide and tall). */
export const MIN_LOGO_SIDE = 120;
/** The widest accepted shape of a wide logo, width divided by height. */
export const MAX_LOGO_ASPECT = 8;
/** The most characters of the text read aloud instead of the picture. */
export const MAX_LOGO_ALT = 125;

/** The settings in force: which picture each slot shows. */
export interface SiteLogoSettings {
  readonly mainImageId: string | null;
  readonly markImageId: string | null;
  readonly footerImageId: string | null;
  /** The footer shows its own logo; false: it shows the main one. */
  readonly footerEnabled: boolean;
  /** Null: the buyer site reads the store name instead. */
  readonly altText: string | null;
}

/** The settings before the first admin change: no logo, the built-in leaf icon. */
export const DEFAULT_SITE_LOGO: SiteLogoSettings = Object.freeze({
  mainImageId: null,
  markImageId: null,
  footerImageId: null,
  footerEnabled: false,
  altText: null,
});

const CONTROL = /\p{C}|\u2028|\u2029/u;

/** The alt text trimmed, or null when it is empty; false when it is too long or holds control characters. */
export function normaliseAlt(value: string): string | null | false {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (Array.from(trimmed).length > MAX_LOGO_ALT || CONTROL.test(trimmed)) return false;
  return trimmed;
}

/** The slots whose picture differs between two versions of the settings. */
export function changedSlots(before: SiteLogoSettings, after: SiteLogoSettings): LogoSlot[] {
  const changed: LogoSlot[] = [];
  if (before.mainImageId !== after.mainImageId) changed.push('main');
  if (before.markImageId !== after.markImageId) changed.push('mark');
  if (
    before.footerImageId !== after.footerImageId ||
    before.footerEnabled !== after.footerEnabled
  ) {
    changed.push('footer');
  }
  return changed;
}

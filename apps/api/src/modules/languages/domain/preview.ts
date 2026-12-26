import type { LanguageSurface } from './surfaces';

// The staff preview of a Draft language (ADR-0057 decision 10; language module build phase 8). An
// admin starts it from Settings › Languages; the API mints a one-time link token, the buyer site (or
// the panel, translation plan 1.3) swaps it for a preview cookie, and every request with that cookie reads the language's saved
// texts while the preview, the admin's session and the admin's permission all still hold.

/** How long a preview lasts from the moment it is started (the database CHECK says the same). */
export const PREVIEW_LIFETIME_SECONDS = 60 * 60;

/** The path of the route that redeems a link, on the buyer site and in a panel (`app/language-preview`). */
export const PREVIEW_SITE_PATH = '/language-preview';

/**
 * The surfaces that can redeem a preview link today. The admin panel joins with its own languages
 * (translation plan 1.4): it needs a controller of its population and the route in the panel.
 */
export const PREVIEW_SURFACES = [
  'site',
  'seller-panel',
] as const satisfies readonly LanguageSurface[];
export type PreviewSurface = (typeof PREVIEW_SURFACES)[number];

/** The surface a start asks for: the site when it names none, null for one without a preview. */
export const parsePreviewSurface = (value: unknown): PreviewSurface | null =>
  value === undefined ? 'site' : (PREVIEW_SURFACES.find((surface) => surface === value) ?? null);

/**
 * The states on the site a language may be in for a preview of the site: Draft or Published, never
 * Turned off. A preview of a panel asks only that the Market has the language: a panel's language is
 * looked at again before it is turned back on.
 */
export const PREVIEWABLE_STATES = ['draft', 'published'] as const;

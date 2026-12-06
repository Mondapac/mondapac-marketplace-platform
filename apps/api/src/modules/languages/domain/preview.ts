// The staff preview of a Draft language (ADR-0057 decision 10; language module build phase 8). An
// admin starts it from Settings › Languages; the API mints a one-time link token, the buyer site
// swaps it for a preview cookie, and every request with that cookie reads the language's saved
// texts while the preview, the admin's session and the admin's permission all still hold.

/** How long a preview lasts from the moment it is started (the database CHECK says the same). */
export const PREVIEW_LIFETIME_SECONDS = 60 * 60;

/** The path of the buyer site's route that redeems a link (apps/web `app/language-preview`). */
export const PREVIEW_SITE_PATH = '/language-preview';

/** The preview states a language may be in: a Draft or a Published language, never Turned off. */
export const PREVIEWABLE_STATES = ['draft', 'published'] as const;

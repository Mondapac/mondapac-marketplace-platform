import { closedObject, isRecord, oneOf, problem, uuid, type Problems } from './fields';
import type { Parsed } from './slides';

// The popup preview (popup upgrade design v3 section 5.3, build PR 2.3). An admin asks for a
// one-time link that shows one popup on the buyer site: a saved version, or the form as it stands,
// unsaved (nothing becomes a version). The API keeps the SHA-256 of the token, bound to the admin's
// account and session and the Market, for 10 minutes. The site spends the token on its first read
// and shows the popup at once over the page asked for; a spent, expired or unknown token answers the
// same refusal.

/** How long a preview link lasts from the moment it is made (the database CHECK says the same). */
export const POPUP_PREVIEW_LIFETIME_SECONDS = 10 * 60;

/** The path of the buyer site's popup preview route (apps/web `app/popup-preview`). */
export const POPUP_PREVIEW_SITE_PATH = '/popup-preview';

/** The buyer pages the site can draw behind a previewed popup. */
export const POPUP_PREVIEW_PAGES = ['home', 'category', 'product'] as const;

/** The page behind the popup; no id: any category or product, the site picks one. */
export interface PopupPreviewPage {
  readonly kind: (typeof POPUP_PREVIEW_PAGES)[number];
  readonly id: string | null;
}

/** The `page` of a preview request; the home page when it names none. */
export function parsePreviewPage(value: unknown): Parsed<PopupPreviewPage> {
  if (value === undefined) return { ok: true, value: { kind: 'home', id: null } };
  const problems: Problems = [];
  if (!isRecord(value)) {
    problem(problems, 'page', 'type');
    return { ok: false, problems };
  }
  if (!closedObject(problems, 'page', value, ['kind', 'id'])) return { ok: false, problems };
  const kind = oneOf(problems, 'page.kind', value.kind, POPUP_PREVIEW_PAGES);
  let id: string | null = null;
  if (value.id !== undefined && value.id !== null) {
    if (kind === 'home') problem(problems, 'page.id', 'not-allowed');
    else id = uuid(problems, 'page.id', value.id)?.toLowerCase() ?? null;
  }
  if (problems.length > 0 || kind === null) return { ok: false, problems };
  return { ok: true, value: { kind, id } };
}

import { INFO_TEMPLATE_KEY, MEMBERSHIP_TEMPLATE_KEY, SYSTEM_PAGES } from './templates';

// The page preview (page editor design v5 section 6, build PR 1.1). An admin who may read pages
// asks for a preview of one version of one page (its draft or its published version); the API
// keeps the SHA-256 of a one-time token bound to that admin's account and session, the Market, the
// page and that version, valid 15 minutes. The admin's Preview window opens the buyer site's
// preview route with the token in a frame; the site spends the token on its first read and draws
// that version with the site's own components. The token grants nothing else, and a spent,
// expired or unknown token answers the same refusal.

/** How long a preview link lasts from the moment it is made (the database CHECK says the same). */
export const PAGE_PREVIEW_LIFETIME_SECONDS = 15 * 60;

/** The path of the buyer site's preview route (apps/web `app/page-preview`). */
export const PAGE_PREVIEW_SITE_PATH = '/page-preview';

/** The versions a preview can show. */
export const PAGE_PREVIEW_VERSIONS = ['draft', 'published'] as const;
export type PagePreviewVersion = (typeof PAGE_PREVIEW_VERSIONS)[number];

/**
 * Whether the buyer site can draw a page alone, without a product, category, seller, search or
 * cart around it: the home page, every landing page, the information and the plan pages. The other system
 * pages draw their modules inside their own lists and are previewed later (future register).
 */
export function previewablePage(page: {
  readonly kind: 'system' | 'dynamic';
  readonly systemKey: string | null;
}): boolean {
  if (page.kind === 'dynamic') return true;
  if (page.systemKey === 'home') return true;
  const definition = page.systemKey === null ? undefined : SYSTEM_PAGES.get(page.systemKey);
  return (
    definition?.templateKey === INFO_TEMPLATE_KEY ||
    definition?.templateKey === MEMBERSHIP_TEMPLATE_KEY
  );
}

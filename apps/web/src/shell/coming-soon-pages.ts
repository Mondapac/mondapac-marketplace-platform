/**
 * Shell links whose pages are not built yet (SEO plan, package 2). Each route answers 200 with a
 * short "coming soon" page (./coming-soon.tsx) that search engines are told not to index; its links
 * are still followed. Remove a route here and its page.tsx when the real page lands, and turn it
 * live in the API's FOOTER_SITE_PAGES (storefront/domain/footer.ts) in the same change. The footer's
 * information pages (src/info/info-route.tsx) stay listed: they fall back to this page until an
 * admin publishes them. Data only, so a browser component may read it.
 */
export const COMING_SOON = {
  '/browse': 'browse',
  '/best-sellers': 'best-sellers',
  '/new': 'new',
  '/express': 'express',
  '/certified': 'certified',
  '/recipes': 'recipes',
  '/gift-cards': 'gift-cards',
  '/help': 'help',
  '/help/delivery': 'help-delivery',
  '/help/returns': 'help-returns',
  '/help/contact': 'help-contact',
  '/help/certificates': 'help-certificates',
  '/delivery-area': 'delivery-area',
  '/about': 'about',
  '/terms': 'terms',
  '/privacy': 'privacy',
  '/cookie-policy': 'cookie-policy',
  '/sell/guidelines': 'sell-guidelines',
  '/sell/terms': 'sell-terms',
} as const;

export type ComingSoonPage = (typeof COMING_SOON)[keyof typeof COMING_SOON];

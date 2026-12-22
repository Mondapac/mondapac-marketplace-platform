// Which modules the buyer site draws, per page template (page editor design v5, phase 0). The
// editor offers only what the page can show, so this table is checked against the shared module
// registry (`@mondapac/ui/storefront-modules`) by test/module-renderers.spec.ts: a module added to a
// template without a renderer here turns that test red. Register a renderer in the same change as
// the module.

/** The modules a page template's route draws, by template key. */
export const DRAWN_MODULES: Readonly<Record<string, readonly string[]>> = {
  'system.home': [
    'banner',
    'category-circles',
    'showcase',
    'product-shelf',
    'sellers-near-you',
    'info-strip',
    'text-block',
    'image-text',
  ],
  'system.offers': ['showcase'],
  'system.category': ['showcase'],
  'system.search': ['showcase'],
  'system.product': ['showcase'],
  'system.seller': ['showcase'],
  'system.cart': ['showcase'],
  'campaign-landing': [
    'banner',
    'product-shelf',
    'showcase',
    'image-text',
    'text-block',
    'faq',
    'info-strip',
  ],
  'brand-page': ['product-shelf', 'showcase', 'banner', 'image-text', 'text-block', 'brand-header'],
  'info-page': ['text-block', 'image-text', 'faq'],
  'system.info': ['text-block', 'image-text', 'faq'],
};

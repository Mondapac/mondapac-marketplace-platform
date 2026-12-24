// Which modules the buyer site draws, per page template (page editor design v5, phase 0). The
// editor offers only what the page can show, so this table is checked against the shared module
// registry (`@mondapac/ui/storefront-modules`) by test/module-renderers.spec.ts: a module added to a
// template without a renderer here turns that test red. Register a renderer in the same change as
// the module.

/** The modules a page template's route draws, by template key. */
export const DRAWN_MODULES: Readonly<Record<string, readonly string[]>> = {
  'system.home': [
    'banner',
    'slider',
    'category-circles',
    'showcase',
    'product-shelf',
    'sellers-near-you',
    'tiles',
    'info-strip',
    'text-block',
    'image-text',
  ],
  'system.offers': ['banner', 'slider', 'product-shelf', 'showcase', 'tiles'],
  'system.category': ['banner', 'slider', 'text-block', 'showcase', 'product-shelf', 'faq'],
  'system.search': ['banner', 'product-shelf', 'showcase', 'slider', 'text-block'],
  'system.product': ['product-shelf', 'showcase', 'banner', 'slider'],
  'system.sellers': ['banner', 'slider', 'text-block'],
  'system.seller': ['banner', 'slider', 'text-block', 'showcase'],
  'system.cart': ['product-shelf', 'showcase', 'banner', 'slider'],
  'campaign-landing': [
    'banner',
    'slider',
    'tiles',
    'product-shelf',
    'showcase',
    'image-text',
    'text-block',
    'faq',
    'info-strip',
    'plan-cards',
    'plan-comparison',
    'my-membership',
    'plan-calculator',
  ],
  'system.membership': [
    'banner',
    'slider',
    'plan-cards',
    'plan-comparison',
    'my-membership',
    'plan-calculator',
    'tiles',
    'text-block',
    'image-text',
    'info-strip',
    'faq',
  ],
  'brand-page': [
    'product-shelf',
    'showcase',
    'banner',
    'slider',
    'tiles',
    'image-text',
    'text-block',
    'brand-header',
  ],
  'info-page': ['text-block', 'image-text', 'faq'],
  'system.info': ['text-block', 'image-text', 'faq'],
};

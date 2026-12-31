// The "base" profile of the AU scenario: version 1 of the platform, raw (owner request of
// 31 Dec 2026). Everything a new installation needs before its first seller, and nothing else: one
// admin, the approved category tree with its attributes, feature sets and filters, the business
// activities, the company details, promotions and buyer reviews switched on, and a plain home page.
// No sellers, products, offers, buyers, orders or sample legal text.
//
// It is the pilot profile without its seller and products, so the two never drift apart. The Seller
// terms page is NOT published here: the loader only holds a sample text, and a raw version must not
// publish a sample. Until the approved text is published, no seller can send an application.
import { pilotProfile } from './pilot.mjs';

/** The packs the profile runs, in order; `handover` runs last and once. */
export const BASE_PACKS = ['admin', 'catalog', 'activities', 'features', 'content', 'handover'];

// A department with no product is hidden from buyers, so with an empty catalogue the slide has no
// link: a slide that points at a hidden category cannot be published.
const SLIDE = {
  title: 'Groceries from local Brisbane sellers',
  body: 'Pantry, fridge, fruit and vegetables in one cart. Every price includes any GST.',
  textTone: 'dark',
};

/** The raw scenario: `scenario` gives the Market's facts and the company details. */
export function baseProfile(scenario, options) {
  const pilot = pilotProfile(scenario, options);
  return {
    ...pilot,
    note: 'Version 1 set-up (scripts/ops-data, base profile)',
    sellers: [],
    products: [],
    offers: {},
    content: { ...pilot.content, slider: { ...pilot.content.slider, slides: [SLIDE] } },
  };
}

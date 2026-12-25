// The documents a seller accepts when they send their application (VER-11; seller sign-up journey
// PR 0.5a). An acceptance is a record of a fact: who accepted which version of which document, when,
// for which seller. It is written once and never changed; a new version is a new acceptance.

/**
 * `seller-terms`: the published storefront page of that key; storefront owns its text and versions.
 * `licence-statement`: one sentence, kept here with its own version number. Always two records,
 * never one for both. A new document widens `seller_acceptances_document_check`.
 */
export const SELLER_DOCUMENTS = ['seller-terms', 'licence-statement'] as const;
export type SellerDocument = (typeof SELLER_DOCUMENTS)[number];

/** The storefront page that holds the Seller terms. */
export const SELLER_TERMS_PAGE = 'seller-terms';

/**
 * The licence statement as the seller reads it beside the tick (Reza's words, 25 Dec 2026; the
 * lawyer reviews them before the first real seller). Changing the words needs a new version: the
 * records of the version before hold the hash of its words. `seller-documents.spec.ts` pins both.
 */
export const LICENCE_STATEMENT = {
  versionNo: 1,
  text: 'I have the licences my business needs.',
} as const;

/** The number of a version as a client names it; null for anything else. */
export const parseVersionNo = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;

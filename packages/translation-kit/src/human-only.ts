/**
 * Texts that only people translate (ADR-0068 decision 5, ADR-0019 R10): the legal pages, and the texts
 * that are the badge of a certificate or name its type on the buyer site. No AI draft of them is ever
 * made: the draft tools leave them out and the import of AI drafts refuses them.
 *
 * An entry that ends with a dot covers every key below it; any other entry is one key. A new badge or
 * legal text adds its key here in the same pull request; taking one away needs a security review.
 */
export const HUMAN_ONLY_KEYS: readonly string[] = [
  'legal.',
  'browse.certified',
  'catalog.certified',
  'coming-soon.pages.certified',
  'home.strip.certified',
  'product.certificate-checked',
  'product.certificate-declared',
  'seller.certificate',
  'seller-panel.catalog.badges.status.',
  'sellers.certificate-checked',
];

export const isHumanOnlyKey = (key: string): boolean =>
  HUMAN_ONLY_KEYS.some((entry) => (entry.endsWith('.') ? key.startsWith(entry) : key === entry));

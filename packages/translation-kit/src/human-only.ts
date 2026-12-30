/**
 * Texts that only people translate (ADR-0068 decision 5, ADR-0019 R10): the legal pages and what a user
 * agrees to or declares, and the texts that are the badge of a certificate, name its type or say its
 * state. No AI draft of them is ever made: the draft tools leave them out and the import of AI drafts
 * refuses them.
 *
 * An entry that ends with a dot covers every key below it; any other entry is one key. A new text of
 * this sort adds its key here in the same pull request; taking one away needs a security review.
 */
export const HUMAN_ONLY_KEYS: readonly string[] = [
  // Legal pages, consent and declarations.
  'legal.',
  'account.auth.agree',
  'account.auth.code.start-note',
  'account.auth.code.welcome.agree',
  'account.auth.social-agree',
  'account.food.consent-2',
  'checkout.agree-account',
  'checkout.agree-order',
  'info-page.english-only',
  'info-page.english-only-links',
  'popup.sign-up.agree',
  'sell.form.privacy-notice',
  'sell.form.terms-later',
  'seller-panel.certification.form.declaration.text',
  'seller-panel.certification.form.requirements.confirm',
  'seller-panel.sellers.submit.agree.',
  // Certificates.
  'assistant.declared-chip',
  'browse.certified',
  'catalog.certified',
  'coming-soon.pages.certified',
  'home.strip.certified',
  'product.certificate-checked',
  'product.certificate-declared',
  'product.certificate-issued',
  'product.certificate-issued-by',
  'product.certificate-issued-manufacturer',
  'product.certificate-issued-manufacturer-by',
  'product.certificate-reviewed',
  'product.certificate-valid-until',
  'product.certificate-verified',
  'product.declared-badge',
  'product.declared-chip',
  'seller.certificate',
  'seller-panel.catalog.badges.status.',
  'sellers.certificate-checked',
];

/** The names of certificate types: people choose their words (ADR-0019 R10). */
export const CERTIFICATE_NAMES: readonly string[] = ['Halal', 'Kosher', 'Vegan', 'Organic'];

export const isHumanOnlyKey = (key: string): boolean =>
  HUMAN_ONLY_KEYS.some((entry) => (entry.endsWith('.') ? key.startsWith(entry) : key === entry));

/** Whether only people translate a text: by its key, or because it is nothing but a certificate type's name. */
export function isHumanOnlyText({
  key,
  english,
}: {
  readonly key: string;
  readonly english: string;
}): boolean {
  const words = english.trim().toLowerCase();
  return isHumanOnlyKey(key) || CERTIFICATE_NAMES.some((name) => name.toLowerCase() === words);
}

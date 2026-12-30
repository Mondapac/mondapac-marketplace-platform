import type { DraftDoubt } from './draft-checks';

/**
 * Texts whose AI translation a specialist human translator still has to read (ADR-0068 decision 5): what a
 * user agrees to or declares, consent and cookies, and the texts that are the badge of a certificate, name
 * its type or say its state. An AI draft of them carries the flag "Needs human review", which stops nothing.
 * It stays after the approval, until a person edits the text or marks it as reviewed.
 *
 * An entry that ends with a dot covers every key below it; any other entry is one key. A new text of
 * this sort adds its key here in the same pull request; taking one away needs a security review.
 * The flag is set when a text is saved: a key added here for a text that already has an AI translation needs
 * a migration that flags the stored rows, as `20261225195000_languages_needs_human_review` does.
 */
export const HUMAN_REVIEW_KEYS: readonly string[] = [
  // Legal pages, consent and declarations.
  'legal.',
  'account.auth.agree',
  'account.auth.code.start-note',
  'account.auth.code.welcome.agree',
  'account.auth.social-agree',
  'account.food.',
  'checkout.agree-account',
  'checkout.agree-order',
  'consent.',
  'cookies.',
  'info-page.english-only',
  'info-page.english-only-links',
  'popup.sign-up.agree',
  // What a buyer with an allergy or a diet relies on.
  'product.food.',
  'review-policy.',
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

/** The names of the certificate types. */
export const CERTIFICATE_NAMES: readonly string[] = ['Halal', 'Kosher', 'Vegan', 'Organic'];

export const isHumanReviewKey = (key: string): boolean =>
  HUMAN_REVIEW_KEYS.some((entry) => (entry.endsWith('.') ? key.startsWith(entry) : key === entry));

/** The doubts that a specialist has to settle: a claim, a certificate, or another meaning. */
const REVIEW_DOUBTS: readonly DraftDoubt[] = ['claim', 'new-claim', 'certificate-name', 'meaning'];

/**
 * Whether an AI draft carries the flag "Needs human review": by its key, because it is nothing but the name
 * of a certificate type, or by its doubts. `doubts` are the ones of the draft's own checks (the Check
 * column), with those that `recheckDraft` and the claim words find.
 */
export function needsHumanReview({
  key,
  english,
  doubts,
}: {
  readonly key: string;
  readonly english: string;
  readonly doubts: readonly DraftDoubt[];
}): boolean {
  const words = english.trim().toLowerCase();
  return (
    isHumanReviewKey(key) ||
    CERTIFICATE_NAMES.some((name) => name.toLowerCase() === words) ||
    doubts.some((doubt) => REVIEW_DOUBTS.includes(doubt))
  );
}

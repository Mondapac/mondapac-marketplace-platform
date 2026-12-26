import type { Id, Temporal } from '@mondapac/shared-kernel';

// What a reviewer asks a seller to correct (ADR-0071 decision 1): parts of the application from a
// closed list, each with a prepared reason and, if wanted, a text. Codes only here; the words are the
// panels'. Neither a code nor its words may give a register value or say that another seller holds
// the business number: `not-confirmed` is the one answer for every such cause.

/** The parts a reviewer may mark, in the order of the form. */
export const CHANGE_PARTS = [
  'store-name',
  'business-name',
  'phone',
  'contact-email',
  'tax-registration',
  'activity',
  'address',
  'registered-address',
  'timezone',
  'identifier',
  'slug',
] as const;
export type ChangePart = (typeof CHANGE_PARTS)[number];

/** The prepared reasons. `other` says nothing on its own, so it needs a text. */
export const CHANGE_REASONS = [
  'incomplete',
  'incorrect',
  'unclear',
  'not-confirmed',
  'not-allowed',
  'other',
] as const;
export type ChangeReason = (typeof CHANGE_REASONS)[number];

/** The most characters of the reviewer's text on one part. */
export const CHANGE_NOTE_MAX_LENGTH = 500;

/** A reviewer's text under the seller's key (label `sellers.change-request.note`). */
export type SealedChangeNote = string & { readonly __sealed: 'change-note' };

/** One marked part as it is stored: the text is ciphertext. */
export interface SealedChangeMark {
  readonly part: ChangePart;
  readonly reason: ChangeReason;
  readonly note: SealedChangeNote | null;
}

/** A changes request on one submission, as it is stored. */
export interface ChangesRequest {
  readonly revisionId: Id<'BusinessFileRevision'>;
  readonly requestedByAccountId: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
  /** In the order of {@link CHANGE_PARTS}. */
  readonly marks: readonly SealedChangeMark[];
}

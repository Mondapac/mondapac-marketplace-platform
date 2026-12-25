import type { FieldIssue } from './promotion';

/** Why an admin rejects a seller's promotion; the seller reads it beside the promotion. */
export const REJECTION_REASONS = [
  'MISLEADING',
  'DISCOUNT_TOO_HIGH',
  'WRONG_PRODUCTS',
  'NAME_OR_TEXT',
  'OTHER',
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const REJECTION_NOTE_MAX = 500;

export interface ReviewRejection {
  readonly reason: RejectionReason;
  /** The admin's words to the seller: plain text, shown as text only. Always there for OTHER. */
  readonly note: string | null;
}

/** Invisible and control characters, but not a new line, a tab or the joiners some scripts need. */
const REFUSED = /(?![\t\n\r\u200C\u200D])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** Reads the reason and note of a rejection, adding what is wrong with them to `fields`. */
export function readRejection(
  input: { readonly reason?: unknown; readonly note?: unknown },
  fields: FieldIssue[],
): ReviewRejection | null {
  const reason = REJECTION_REASONS.find((candidate) => candidate === input.reason);
  if (reason === undefined) fields.push({ path: 'rejectionReason', code: 'value' });
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') {
      fields.push({ path: 'rejectionNote', code: 'type' });
      return null;
    }
    const text = input.note.trim();
    if (Array.from(text).length > REJECTION_NOTE_MAX) {
      fields.push({ path: 'rejectionNote', code: 'length' });
      return null;
    }
    if (REFUSED.test(text)) {
      fields.push({ path: 'rejectionNote', code: 'format' });
      return null;
    }
    note = text === '' ? null : text;
  }
  if (reason === 'OTHER' && note === null) {
    fields.push({ path: 'rejectionNote', code: 'required' });
  }
  return reason === undefined ? null : { reason, note };
}

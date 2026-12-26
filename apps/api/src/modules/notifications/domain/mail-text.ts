import type { Id, Temporal } from '@mondapac/shared-kernel';

// The text of a mail as the store holds it, and the limits of its editing (email texts plan PR 1.1, ADR-0075).

/** What the admin says of the translations: they are written again, or they still say the same. */
export const MAIL_TEXT_CHANGE_KINDS = ['meaning-changed', 'small-fix'] as const;
export type MailTextChangeKind = (typeof MAIL_TEXT_CHANGE_KINDS)[number];

/** `reset`: one mail is back on the code's text; `all-reset`: every mail is, at once. */
export const MAIL_TEXT_ACTIONS = ['published', 'reset', 'all-reset'] as const;
export type MailTextAction = (typeof MAIL_TEXT_ACTIONS)[number];

/** How many texts one admin may publish in an hour. */
export const PUBLISHES_PER_HOUR = 10;
export const MAX_NOTE_LENGTH = 500;
/** The most bytes a draft may have; the database stops at 64 kB. */
export const MAX_DRAFT_BYTES = 48_000;

/** The text of one mail in one state, as the store holds it. */
export interface MailTextRow {
  readonly id: Id<'MailText'>;
  readonly mailId: string;
  readonly stateId: string | null;
  /** Raised by every change, of the draft too. */
  readonly version: number;
  /** The last row of the history; 0 before the first publish. */
  readonly revision: number;
  /** Null while the code's text is sent. */
  readonly published: StoredMailText | null;
  readonly draft: StoredMailText | null;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: Id<'Account'>;
}

export interface StoredMailText {
  /** Unchecked: it may be older than the code. */
  readonly text: unknown;
  /** The default it was written against. */
  readonly baseFingerprint: string;
}

export interface MailTextRevision {
  readonly revision: number;
  readonly action: MailTextAction;
  /** Null for a return to the default. */
  readonly text: StoredMailText | null;
  readonly changeKind: MailTextChangeKind;
  readonly note: string | null;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: Id<'Account'>;
}

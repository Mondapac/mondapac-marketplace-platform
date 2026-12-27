import type { CallContext } from '@mondapac/shared-kernel';

export const NOTICE_PERIOD = Symbol('LoyaltyNoticePeriod');

/** How many days before a change that takes something away buyers are told: a law and tax rule (ADR-0076). */
export interface NoticePeriod {
  /** For a change decided now. Null: it cannot be read, so nothing is published. Outside a unit. */
  days(context: CallContext): Promise<number | null>;
}

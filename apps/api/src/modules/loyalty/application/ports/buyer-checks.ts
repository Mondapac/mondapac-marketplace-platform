import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Why a buyer's points cannot be used now: `code` is for the log only. */
export interface BuyerObjection {
  readonly refusal: 'EMAIL_NOT_VERIFIED' | 'ACCOUNT_CHECK';
  readonly code: string;
}

/** What other modules know against a buyer who turns points into a reward. */
export interface BuyerChecks {
  /** Null: nothing. Asked with the system context, outside any unit. Throws when it cannot be told. */
  objection(context: CallContext, accountId: Id<'Account'>): Promise<BuyerObjection | null>;
}

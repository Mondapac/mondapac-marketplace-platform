import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The catalog's question to `sellers` about the acting seller before its approval (ADR-0071 decision
 * 2): may it prepare its store? Only `drafting` stands in for the may-sell check, and only in the use
 * cases of `test/contracts/drafting-use-cases.json`. The adapter passes the caller's context
 * unchanged and no seller id; any fault is `closed`. It opens units of its own, so ask it outside
 * any unit. The method keeps the name of the contract: the contract test finds the askers by it.
 */
export interface SellerDraftingReader {
  draftingEligibility(context: CallContext): Promise<'approved' | 'drafting' | 'closed'>;
}

export const SELLER_DRAFTING_READER = Symbol('SELLER_DRAFTING_READER');

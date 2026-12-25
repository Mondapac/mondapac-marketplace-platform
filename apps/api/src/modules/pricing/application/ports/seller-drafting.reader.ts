import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Pricing's question to `sellers` about the acting seller (ADR-0071 decision 2): approved, preparing
 * its store before approval, or neither. Only the two use cases of
 * `test/contracts/drafting-use-cases.json` ask it, and `drafting` opens nothing but the regular
 * price of an own draft product. The adapter passes the caller's context unchanged and no seller id;
 * any fault is `closed`. It opens units of its own, so ask it outside any unit. The method keeps the
 * name of the contract: the contract test finds the askers by it.
 */
export interface SellerDraftingReader {
  draftingEligibility(context: CallContext): Promise<'approved' | 'drafting' | 'closed'>;
}

export const SELLER_DRAFTING_READER = Symbol('PRICING_SELLER_DRAFTING_READER');

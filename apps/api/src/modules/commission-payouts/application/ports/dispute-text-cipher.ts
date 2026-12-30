import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { DisputeNoteKind } from '../../domain/dispute-case-work';

/** The buyer was erased, so nothing sealed for them can be written or read any more. */
export type BuyerKeyDestroyed = { readonly code: 'subject-key.destroyed' };

/**
 * Seals the texts admins write on a dispute under the subject key of the buyer the order belongs to:
 * erasing the buyer makes them unreadable. A note and a seller's answer have labels of their own, so
 * one can never be read as the other. Call it outside a unit of work.
 */
export interface DisputeTextCipher {
  seal(
    market: MarketContext,
    buyerId: Id<'Account'>,
    kind: DisputeNoteKind,
    text: string,
  ): Promise<Result<string, BuyerKeyDestroyed>>;

  open(
    market: MarketContext,
    buyerId: Id<'Account'>,
    kind: DisputeNoteKind,
    sealed: string,
  ): Promise<Result<string, BuyerKeyDestroyed>>;
}

export const DISPUTE_TEXT_CIPHER = Symbol('COMMISSION_PAYOUTS_DISPUTE_TEXT_CIPHER');

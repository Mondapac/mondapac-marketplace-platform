import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { SealedChangeNote } from '../../domain/changes-request';
import type { SellerKeyDestroyed } from './seller-file-cipher';

/**
 * Seals and opens a reviewer's text on a marked part (ADR-0071 decision 1.4) under the seller's
 * subject key. Called outside the use case's unit, as {@link SellerFileCipher}. The text goes to the
 * Seller Owner and to reviewers only, never to a log, an event, an audit row or a mail.
 */
export interface ChangeNoteCipher {
  seal(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    note: string,
  ): Promise<Result<SealedChangeNote, SellerKeyDestroyed>>;

  open(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sealed: SealedChangeNote,
  ): Promise<Result<string, SellerKeyDestroyed>>;
}

export const CHANGE_NOTE_CIPHER = Symbol('CHANGE_NOTE_CIPHER');

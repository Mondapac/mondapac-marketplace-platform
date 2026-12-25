import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SavedCode, SavedCodeRecord } from '../../domain/saved-code';

/** Whose a generated code is: in this account, tied to another one, or in nobody's way. */
export type SavedCodeHold = 'own' | 'other' | 'none';

/** The codes customers added to their accounts (`promotions.promotion_saved_codes`). */
export interface SavedCodeRepository {
  /**
   * Adds the code to the account, once: adding it again is `saved` too. A generated code is locked
   * first, so that a redemption of it and another account's call wait; one for a single order is
   * then this account's alone. `taken` when no use of it is left or another account has it: the
   * caller must not say which.
   */
  save(market: MarketContext, saved: SavedCode): Promise<'saved' | 'taken'>;
  /** The account's own row of this public code or this hash. */
  findOwn(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    code: Pick<SavedCode, 'code' | 'codeHash'>,
  ): Promise<SavedCodeRecord | null>;
  /** The hash behind the reference of a generated code, for its own account only. */
  hashOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    id: Id<'SavedCode'>,
  ): Promise<string | null>;
  holdOf(
    market: MarketContext,
    codeHash: string,
    customerAccountId: Id<'Account'> | null,
  ): Promise<SavedCodeHold>;
  /** The customer's saved codes, newest first. */
  listOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    limit: number,
  ): Promise<readonly SavedCodeRecord[]>;
  /** The customers who added a code of one of the promotions, by account id, after `after`. */
  ownersOf(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<readonly Id<'Account'>[]>;
  /**
   * Account deletion: removes the account's rows; how many. A code tied to the account stays tied,
   * so it ends with the account.
   */
  forget(market: MarketContext, customerAccountId: Id<'Account'>): Promise<number>;
}

export const SAVED_CODE_REPOSITORY = Symbol('PROMOTIONS_SAVED_CODE_REPOSITORY');

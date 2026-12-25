import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { TranslatorScope } from '../../domain/translator-scope';

export interface TranslatorScopeRecord extends TranslatorScope {
  readonly accountId: Id<'Account'>;
  readonly version: number;
  readonly addedAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
}

/** The scopes of the translators (`languages.translator_scopes`), always scoped by the Market. */
export interface TranslatorScopeRepository {
  list(market: MarketContext): Promise<readonly TranslatorScopeRecord[]>;
  find(market: MarketContext, accountId: Id<'Account'>): Promise<TranslatorScopeRecord | null>;
  /**
   * Writes the scope of an account: a first one for version 1, else over the version before it;
   * false when someone else wrote first (nothing written).
   */
  put(market: MarketContext, record: TranslatorScopeRecord): Promise<boolean>;
  /** False when the row is gone or its version moved. */
  remove(
    market: MarketContext,
    accountId: Id<'Account'>,
    expectedVersion: number,
  ): Promise<boolean>;
}

export const TRANSLATOR_SCOPE_REPOSITORY = Symbol('TRANSLATOR_SCOPE_REPOSITORY');

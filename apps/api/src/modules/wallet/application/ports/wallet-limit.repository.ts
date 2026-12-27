import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { LimitRepository } from '../../../../platform/dated-limits';
import type { WalletLimitSetting } from '../../domain/wallet-limits';

/** The dated changes of the wallet's numbers. Every call runs in the caller's open unit. */
export interface WalletLimitRepository extends LimitRepository<WalletLimitSetting> {
  /** Marks that the admins were told that a change is in force; false when another run did it. */
  announce(market: MarketContext, id: Id<'LimitVersion'>, at: Temporal.Instant): Promise<boolean>;
  /** The changes that waited, are in force by `at` and were not announced yet, oldest first. */
  unannounced(
    market: MarketContext,
    at: Temporal.Instant,
  ): Promise<readonly { readonly id: Id<'LimitVersion'>; readonly setting: WalletLimitSetting }[]>;
}

export const WALLET_LIMIT_REPOSITORY = Symbol('WALLET_LIMIT_REPOSITORY');

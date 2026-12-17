import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AppearanceLook } from '../../domain/appearance-look';

export interface AppearanceLookRecord {
  readonly version: number;
  readonly look: AppearanceLook;
  readonly changedAt: Temporal.Instant;
}

/**
 * The appearance look history of one Market (`storefront.appearance_settings`, insert-only). Every
 * method runs inside the caller's unit of work and is scoped by the Market.
 */
export interface AppearanceLookStore {
  /** The newest version, or null before the first admin change. */
  latest(market: MarketContext): Promise<AppearanceLookRecord | null>;

  /** Appends the next version; false when that version already exists (a concurrent change). */
  append(
    market: MarketContext,
    record: AppearanceLookRecord & { readonly changedBy: Id<'Account'> },
  ): Promise<boolean>;
}

export const APPEARANCE_LOOK_STORE = Symbol('STOREFRONT_APPEARANCE_LOOK_STORE');

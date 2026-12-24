import type { MarketContext } from '@mondapac/shared-kernel';
import type { StoreHoursLimits } from '../../domain/store-hours';

/** The Market's limits of store hours and status (ADR-0064 decision 10); null: no sellers here. */
export interface StoreHoursLimitsPolicy {
  limits(market: MarketContext): StoreHoursLimits | null;
}

export const STORE_HOURS_LIMITS_POLICY = Symbol('STORE_HOURS_LIMITS_POLICY');

import type { MarketContext } from '@mondapac/shared-kernel';

export interface LoyaltySettings {
  /** Whether purchases earn points at all. */
  readonly enabled: boolean;
  /** Whether the Market's tax answer for rewards the platform pays is in. */
  readonly taxConfirmed: boolean;
  /** 100 for a currency with cents, 1 for one without. */
  readonly minorUnitsPerMajor: bigint;
}

/** The Market's settings of the points program. */
export interface LoyaltyPolicy {
  settings(market: MarketContext): LoyaltySettings;
}

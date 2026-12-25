import type { MarketContext } from '@mondapac/shared-kernel';

/** What the Market's configuration says about marketing consent. */
export interface ConsentPolicy {
  /**
   * Whether a customer may choose the kinds of marketing email (`notifications.emailKinds`). Off,
   * there is one choice for all; the kinds a customer already chose are still respected.
   */
  emailKindsEnabled(market: MarketContext): boolean;
}

export const CONSENT_POLICY = Symbol('CONSENT_POLICY');

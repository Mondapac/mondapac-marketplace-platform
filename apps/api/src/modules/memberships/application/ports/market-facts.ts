import type { MarketContext } from '@mondapac/shared-kernel';

/** What the plans of a Market start from (Market configuration; never a default Market). */
export interface MarketFacts {
  of(market: MarketContext): {
    /** IANA zone, the start value of a new program's zone (ADR-0005). */
    readonly timeZone: string;
    /** The currency of every price and money bound in a plan. */
    readonly currency: string;
    /** The language a text falls back to (ADR-0057). */
    readonly defaultLocale: string;
    /**
     * Whether the tax adviser confirmed the GST treatment of what the platform pays for a buyer. Until
     * then no program may give buyers a benefit the platform pays (fixed decision 2 of the plan).
     */
    readonly gstRulingConfirmed: boolean;
  };
}

export const MARKET_FACTS = Symbol('MARKET_FACTS');

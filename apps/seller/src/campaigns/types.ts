import type { WeeklyHours } from '@mondapac/ui';
import type { Reward } from '../discounts/types.ts';

// What the panel reads of the campaigns Mondapac shares with sellers (apps/api promotions, marketing
// plan PR 0.7). Amounts are digit strings of minor units; instants are ISO strings.

export const CAMPAIGNS_PATH = 'promotions/seller/campaigns';
export const PAYOUT_PREVIEW_PATH = 'promotions/seller/payout-preview';
export const CAMPAIGNS_HREF = '/campaigns';
export const campaignHref = (id: string): string => `${CAMPAIGNS_HREF}/${encodeURIComponent(id)}`;
export const optInPath = (id: string): string =>
  `${CAMPAIGNS_PATH}/${encodeURIComponent(id)}/opt-in`;

export interface SellerCampaign {
  readonly id: string;
  readonly name: string;
  readonly startsAt: string;
  readonly endsAt: string | null;
  /** The hours and weekdays it runs in, on the Market's clock; null for all the time. */
  readonly hours: WeeklyHours | null;
  readonly started: boolean;
  /** No buyer gets money off yet. */
  readonly testMode: boolean;
  readonly reward: Reward;
  /** The part of the discount Mondapac pays, in basis points of the discount. */
  readonly platformShareBps: number;
  /** Of a percentage: what each side pays, in basis points of the price; null for an amount. */
  readonly sellerPaysBps: number | null;
  readonly platformPaysBps: number | null;
  readonly capMinor: string | null;
  readonly maxPerOrderMinor: string | null;
  readonly combinable: boolean;
  readonly currency: string;
  /** The version of the terms; a join names it. */
  readonly updatedAt: string;
  readonly optedIn: boolean;
  readonly optedInAt: string | null;
  /** When the store was last taken out: it left, or the terms changed. */
  readonly leftAt: string | null;
  readonly eligible: {
    /** Everything the store sells, chosen products, or whole categories or brands. */
    readonly scope: 'ALL' | 'LISTED' | 'CATEGORIES' | 'BRANDS';
    /** How many of the campaign's products the store sells; null when unknown. */
    readonly count: number | null;
    /** At most 100 of them. */
    readonly productIds: readonly string[];
    /** The categories or brands of those two scopes. */
    readonly groupIds: readonly string[];
  };
}

/** `GET promotions/seller/campaigns`. */
export interface SellerCampaigns {
  readonly joined: readonly SellerCampaign[];
  readonly available: readonly SellerCampaign[];
}

/** `GET promotions/seller/payout-preview`. */
export interface PayoutPreview {
  readonly currency: string;
  readonly priceMinor: string;
  readonly discountMinor: string;
  readonly sellerFundedMinor: string;
  readonly platformFundedMinor: string;
  readonly shopperPaysMinor: string;
  readonly commissionRateBps: number;
  readonly commissionMinor: string;
  readonly commissionTaxRateBps: number | null;
  readonly commissionTaxIncluded: boolean;
  readonly commissionTaxMinor: string;
  readonly sellerReceivesMinor: string;
  /** The same sale at the full price. */
  readonly sellerReceivesWithoutMinor: string;
  readonly taxRateEstimated: boolean;
}

export const campaignOf = (all: SellerCampaigns, id: string): SellerCampaign | null =>
  [...all.joined, ...all.available].find((campaign) => campaign.id === id) ?? null;

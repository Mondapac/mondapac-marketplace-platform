import type { MarketContext } from '@mondapac/shared-kernel';
import type { Occasion } from '../../domain/occasion';

/** The Market's marketing settings (Market config `marketing`). */
export interface MarketingSettings {
  readonly currency: string;
  /** The Market's IANA zone: the days of the calendar and of an occasion are in it. */
  readonly timeZone: string;
  /** A campaign budget above this, in minor units, needs a fresh two-step code. */
  readonly budgetStepUpMinor: bigint;
  readonly occasions: readonly Occasion[];
  /** Linked popups, slides and showcases show only while a planned campaign that holds them runs. */
  readonly campaignDisplay: boolean;
  /** Whether campaign links are counted and tied to orders; off, a link only opens its page. */
  readonly campaignLinks: boolean;
  /** Whether shops can invite shops. Off: nothing is offered; the referrals that exist go on. */
  readonly sellerReferral: boolean;
  /** The owner's tax answer for the Market (R12); without it no commission reward is given. */
  readonly rewardsAllowed: boolean;
  /** The Market's normal commission rate, the most a referral rate can be; null when not set. */
  readonly commissionRateBps: number | null;
}

export interface MarketingPolicy {
  /** Null when the Market configures no marketing: it is unavailable there (fail closed). */
  settings(market: MarketContext): MarketingSettings | null;
}

export const MARKETING_POLICY = Symbol('MARKETING_POLICY');

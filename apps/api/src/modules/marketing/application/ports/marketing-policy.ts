import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { Occasion } from '../../domain/occasion';
import type { OrderMargin } from '../../domain/referral-cost';

/** The Market's marketing settings (Market config `marketing`). */
export interface MarketingSettings {
  readonly currency: string;
  /** The Market's IANA zone: the days of the calendar and of an occasion are in it. */
  readonly timeZone: string;
  /** A campaign budget above this, in minor units, needs a fresh two-step code. */
  readonly budgetStepUpMinor: bigint;
  /** The occasions the Market starts with; admins change and add to them (`occasionsOf`). */
  readonly startingOccasions: readonly Occasion[];
  /** Linked popups, slides and showcases show only while a planned campaign that holds them runs. */
  readonly campaignDisplay: boolean;
  /** Whether campaign links are counted and tied to orders; off, a link only opens its page. */
  readonly campaignLinks: boolean;
  /** The emails of campaigns; null when the Market configures none (they are off). */
  readonly campaignEmails: CampaignEmailSettings | null;
  /** Whether shops can invite shops. Off: nothing is offered; the referrals that exist go on. */
  readonly sellerReferral: boolean;
  /** Whether sellers pay a commission in the Market: without one there is nothing to reward with. */
  readonly takesCommission: boolean;
  /** What an order leaves, for the cost check of the shop referral; null when not set. */
  readonly orderMargin: Omit<OrderMargin, 'paymentFeeBps' | 'paymentFeeFixedMinor'> | null;
}

/** The Market's rules for campaign emails (Market config `marketing.campaignEmails`). */
export interface CampaignEmailSettings {
  /** `test` counts and mails only the test accounts. */
  readonly mode: 'off' | 'test' | 'live';
  /** The same for the phone notifications of campaigns; everything below holds for both. */
  readonly pushMode: 'off' | 'test' | 'live';
  readonly testAccountIds: readonly Id<'Account'>[];
  /** More recipients than this need a second person. */
  readonly approvalAbove: number;
  /** The part of the recipients that gets nothing, in basis points, to compare with. */
  readonly holdOutBps: number;
  /** The buyer site the button opens, scheme and host. */
  readonly linkOrigin: string;
  /** How long one run may send for this Market, so all Markets fit in one run of the job. */
  readonly runBudgetMs: number;
}

export interface ReferralRewardTax {
  /**
   * Whether the tax adviser's answer on commission is in (topic `commission`, R12); without it no
   * commission reward is given. Ask it before a unit. Throws when it cannot be read.
   */
  rewardsOpen(context: CallContext): Promise<boolean>;
}

export interface MarketingPolicy {
  /** Null when the Market configures no marketing: it is unavailable there (fail closed). */
  settings(market: MarketContext): MarketingSettings | null;
}

export const MARKETING_POLICY = Symbol('MARKETING_POLICY');

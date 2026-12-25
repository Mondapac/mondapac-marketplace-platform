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
}

export interface MarketingPolicy {
  /** Null when the Market configures no marketing: it is unavailable there (fail closed). */
  settings(market: MarketContext): MarketingSettings | null;
}

export const MARKETING_POLICY = Symbol('MARKETING_POLICY');

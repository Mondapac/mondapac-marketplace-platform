import type { MarketContext } from '@mondapac/shared-kernel';
import type { CorrectionLimits } from '../../domain/corrections';

export interface LoyaltySettings {
  /** Whether purchases earn points at all. */
  readonly enabled: boolean;
  /** Whether the Market's tax answer for rewards the platform pays is in. */
  readonly taxConfirmed: boolean;
  /** The zone of the Market: its months are the months of the missions. */
  readonly timeZone: string;
}

/** Within what shops give extra points and an admin sets their price (marketing PR 6.8). */
export interface ShopPointsSettings {
  readonly enabled: boolean;
  /** The most extra points a shop gives per major unit of the currency. */
  readonly maxPerMajor: number;
  /** What shops pay for 100 points until an admin sets a price, in minor units without tax. */
  readonly startPricePer100: bigint;
  readonly currency: string;
}

export interface ShopPointsPolicy {
  /** Null when the Market does not configure them. */
  shopPoints(market: MarketContext): ShopPointsSettings | null;
}

/** The Market's settings of the points program. */
export interface LoyaltyPolicy {
  settings(market: MarketContext): LoyaltySettings;
}

/** Within what an admin sets the program. */
export interface ProgramSettings extends LoyaltySettings {
  readonly currency: string;
  /** The most money one reward may give. */
  readonly maxRewardMinor: bigint;
  /** The least points of a free delivery, and of one month of a plan. */
  readonly minDeliveryPoints: number;
  readonly minPlanMonthPoints: number;
  /** Whether buyers are told of a loss before it starts; without that none is published (R20). */
  readonly lossNoticeOn: boolean;
  /** The most of a purchase the points may give back, in hundredths of a percent. */
  readonly maxReturnBps: number;
  /** What an admin may correct by hand; null: nobody corrects. */
  readonly corrections: CorrectionLimits | null;
}

/** Both switches of the Market's config, as for giving points (R12). */
export const isOpen = (settings: ProgramSettings | null): settings is ProgramSettings =>
  settings !== null && settings.enabled && settings.taxConfirmed;

export interface ProgramPolicy {
  /** Null when the Market configures no points program. */
  program(market: MarketContext): ProgramSettings | null;
}

export const PROGRAM_POLICY = Symbol('PROGRAM_POLICY');

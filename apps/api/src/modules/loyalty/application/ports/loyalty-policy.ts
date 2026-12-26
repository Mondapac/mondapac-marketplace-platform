import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { CorrectionLimits } from '../../domain/corrections';

export interface LoyaltySettings {
  /** Whether purchases earn points at all. */
  readonly enabled: boolean;
  /** The zone of the Market: its months are the months of the missions. */
  readonly timeZone: string;
}

/** The tax answer on rewards the platform pays. Points are given and turned into rewards only with it. */
export interface RewardTax {
  /**
   * Whether it is in: the Market's own lock (`promotions.gstRulingConfirmed`) and the adviser topic
   * `gifts-and-credit` are both open (ADR-0073 decision 4). Asked before a unit, never inside one.
   * Throws when it cannot be read: a job tries again, a request does as if it were closed.
   */
  taxConfirmed(context: CallContext): Promise<boolean>;
}

/** The Market's settings of the points program. */
export interface LoyaltyPolicy extends RewardTax {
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

export interface ProgramPolicy extends RewardTax {
  /** Null when the Market configures no points program. */
  program(market: MarketContext): ProgramSettings | null;
}

export const PROGRAM_POLICY = Symbol('PROGRAM_POLICY');

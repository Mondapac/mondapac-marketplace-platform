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
   * Whether it is in: the adviser topic `gifts-and-credit` is open (ADR-0073 decision 4). Asked before a unit, never inside one.
   * Throws when it cannot be read: a job tries again, a request does as if it were closed.
   */
  taxConfirmed(context: CallContext): Promise<boolean>;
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
export interface LoyaltyPolicy extends RewardTax {
  settings(market: MarketContext): LoyaltySettings;
}

/** What the Market file alone says about the program. */
export interface ProgramBasics extends LoyaltySettings {
  readonly currency: string;
  /** Whether buyers are told of a loss before it starts; without that none is published (R20). */
  readonly lossNoticeOn: boolean;
}

/** Within what an admin sets the program: with the limits in force. */
export interface ProgramSettings extends ProgramBasics {
  /** The most money one reward may give. */
  readonly maxRewardMinor: bigint;
  /** The least points of a free delivery, and of one month of a plan. */
  readonly minDeliveryPoints: number;
  readonly minPlanMonthPoints: number;
  /** The most of a purchase the points may give back, in hundredths of a percent. */
  readonly maxReturnBps: number;
  /** What an admin may correct by hand; null: nobody corrects. */
  readonly corrections: CorrectionLimits | null;
}

export interface ProgramPolicy extends RewardTax {
  /** Null when the Market configures no points program. */
  program(market: MarketContext): ProgramBasics | null;
}

/** For whoever needs the limits: an admin changes them, so they are read, never taken from the file. */
export interface ProgramLimitsPolicy extends ProgramPolicy {
  /**
   * With the limits in force now. Null when the Market configures no points program. Opens a unit of
   * its own. Throws when the changes cannot be read: never a guess.
   */
  inForce(market: MarketContext): Promise<ProgramSettings | null>;
  /** The same in the caller's open unit. */
  inForceInUnit(market: MarketContext): Promise<ProgramSettings | null>;
}

/**
 * The settings of a program that is open: the Market's switch is on and the tax answer is in, as for
 * giving points (R12). Before a unit. Null: closed. Throws when the tax answer cannot be read.
 */
export async function openProgram(
  { policy }: { readonly policy: ProgramPolicy },
  context: CallContext,
): Promise<ProgramBasics | null> {
  const settings = policy.program(context.market);
  if (settings === null || !settings.enabled) return null;
  return (await policy.taxConfirmed(context)) ? settings : null;
}

/** The same for a request of a person: what cannot be read is closed. */
export const openForRequest = (
  deps: { readonly policy: ProgramPolicy },
  context: CallContext,
): Promise<ProgramBasics | null> => openProgram(deps, context).catch(() => null);

export const PROGRAM_POLICY = Symbol('PROGRAM_POLICY');

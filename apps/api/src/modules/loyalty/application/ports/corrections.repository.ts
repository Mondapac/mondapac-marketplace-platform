import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PointCorrection } from '../../domain/corrections';

/** From what amount owed the admins are warned. The highest version is the level now. */
export interface LiabilityAlert {
  /** 0 before the first. */
  readonly version: number;
  readonly currency: string | null;
  /** Minor units; null: no warning. */
  readonly levelMinor: bigint | null;
}

/**
 * Corrections by hand and the level of the warning, inside the caller's unit and scoped to its Market.
 * Every write of a correction is under the lock of the buyer's points account.
 */
export interface CorrectionsRepository {
  findByKey(
    market: MarketContext,
    accountId: Id<'Account'>,
    requestKey: string,
  ): Promise<PointCorrection | null>;
  /** The points corrected for a buyer in a month within the limits, both ways counted up. */
  usedForBuyer(market: MarketContext, accountId: Id<'Account'>, month: string): Promise<number>;
  usedByAdmin(market: MarketContext, adminId: Id<'Account'>, month: string): Promise<number>;
  /** Counts points into the admin's month and locks it; false, and nothing counted, over `limit`. */
  takeFromMonth(
    market: MarketContext,
    adminId: Id<'Account'>,
    month: string,
    points: number,
    limit: number,
  ): Promise<boolean>;
  add(market: MarketContext, correction: PointCorrection): Promise<void>;
  /** The buyer was erased: their notes go. */
  forgetNotes(market: MarketContext, accountId: Id<'Account'>): Promise<void>;
  alert(market: MarketContext): Promise<LiabilityAlert>;
  /** False when the version is there already. */
  setAlert(
    market: MarketContext,
    alert: LiabilityAlert & { readonly currency: string },
    by: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

export const CORRECTIONS_REPOSITORY = Symbol('CORRECTIONS_REPOSITORY');

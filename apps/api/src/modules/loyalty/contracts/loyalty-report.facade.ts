import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** Points with how many buyers they are of, so the reader can hold back those of too few. */
export interface PointsOfBuyers {
  readonly points: bigint;
  readonly buyers: number;
}

/** How the points program of a Market does, from the ledger. No buyer is named. */
export interface PointsFigures {
  /** The program is open; closed, the figures are those of before. */
  readonly open: boolean;
  /** What buyers call the points; null before they have a name. */
  readonly name: string | null;
  readonly currency: string;
  /** Earned in the window, waiting at first. `buyers` stops at {@link POINTS_BUYERS_COUNTED}. */
  readonly given: PointsOfBuyers;
  /** Used for rewards in the window, net of points that went back; counted like `given`. */
  readonly used: PointsOfBuyers;
  /**
   * Now, as on the report page: usable points and those of rewards that are being made, with `buyers`
   * who have usable points. `minor` is null while no reward in force gives money; `passed` tells
   * whether it is at the warning level or above, null when that cannot be said.
   */
  readonly owed: PointsOfBuyers & {
    readonly minor: bigint | null;
    readonly passed: boolean | null;
  };
  /** Now: points of orders that can still be sent back. */
  readonly pending: PointsOfBuyers;
  /** Now: usable points that end within `days`; null while no points end. */
  readonly ending: (PointsOfBuyers & { readonly days: number }) | null;
  /** Now: the open accounts of the ledger. */
  readonly members: number;
  /**
   * Now: the members by their plan of the buyers' clubs that are on. Null when the caller may not see the plans of
   * members, they cannot be read, or there are more than 20,000 members.
   */
  readonly levels: readonly PointsLevel[] | null;
}

export interface PointsLevel {
  readonly programId: string;
  readonly programName: string;
  readonly name: string;
  readonly members: number;
}

/** From here on `buyers` of what moved is not counted further. */
export const POINTS_BUYERS_COUNTED = 100;

/** What `reporting` asks for Analytics > Marketing (marketing plan PR 6.9). Not exposed over HTTP. */
export interface LoyaltyReportFacade {
  /**
   * Rule `permissions [loyalty.program.view]`, an admin, with the caller's `CallContext` unchanged.
   * Null in a Market without a points program.
   */
  pointsFigures(
    context: CallContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<Result<PointsFigures | null, AccessDenied>>;
}

/** Nest token of the {@link LoyaltyReportFacade}, provided and exported by `LoyaltyModule`. */
export const LOYALTY_REPORT_FACADE = Symbol('LOYALTY_REPORT_FACADE');

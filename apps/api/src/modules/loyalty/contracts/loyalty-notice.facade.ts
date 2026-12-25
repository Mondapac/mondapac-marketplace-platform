import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { NoticeChange } from '../domain/change-notice';

export type { NoticeChange } from '../domain/change-notice';
export type { Reward as NoticeReward } from '../domain/rewards';

/** A published change that takes something away from buyers and has not started. */
export interface ProgramNotice {
  readonly version: number;
  readonly startsAt: Temporal.Instant;
  /** The Market's zone: the change starts at the beginning of a day there. */
  readonly timeZone: string;
  readonly currency: string;
  /** What buyers call the points. */
  readonly pointsName: string;
  readonly changes: readonly NoticeChange[];
  /** The names of the plans; one of `changes` that is not here was retired. */
  readonly planNames: ReadonlyMap<string, string>;
}

/**
 * What `notifications` asks to tell buyers about a change of the points program before it starts
 * (marketing plan R20, PR 6.2). Each method runs one use case with the caller's `CallContext`
 * unchanged; rule `system`. Not exposed over HTTP.
 */
export interface LoyaltyNoticeFacade {
  /** The change buyers have to be told about now, or null. */
  pendingNotice(
    context: CallContext,
  ): Promise<Result<ProgramNotice | null, { readonly code: string }>>;
  /** Whether that version still waits to start: it was not cancelled and has not begun. */
  isPending(
    context: CallContext,
    version: number,
  ): Promise<Result<boolean, { readonly code: string }>>;
  /** Buyers with points, waiting or usable, whose account is open; by id, after `after`. */
  buyersWithPoints(
    context: CallContext,
    page: { readonly after: Id<'Account'> | null; readonly limit: number },
  ): Promise<Result<readonly Id<'Account'>[], { readonly code: string }>>;
}

/** Nest token of the {@link LoyaltyNoticeFacade}, provided and exported by `LoyaltyModule`. */
export const LOYALTY_NOTICE_FACADE = Symbol('LOYALTY_NOTICE_FACADE');

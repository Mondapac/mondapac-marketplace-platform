import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { PointsLevel } from '../../contracts/loyalty-report.facade';
import type { PlanColumn } from '../../domain/program-draft';

/** What the admin side of the points program needs from memberships, reporting and identity. */
export interface ProgramPeers {
  /** The plans of the buyers' club that are not retired, by rank; null when they cannot be read. */
  plans(context: CallContext): Promise<readonly PlanColumn[] | null>;
  /**
   * What buyers paid for goods in the last 30 days, in minor units. Null when it is not known, and
   * when the admin may not see it.
   */
  salesOfLastMonth(context: CallContext): Promise<bigint | null>;
  /**
   * The buyers' plans that are not retired, for the system actor; one that is not `known` has no members
   * and a name that is not public. Null when they cannot be read.
   */
  planNames(
    context: CallContext,
  ): Promise<ReadonlyMap<string, { readonly name: string; readonly known: boolean }> | null>;
  /**
   * How many of these buyers are on each plan of the club; plans nobody of them is on are left out. Null
   * when the admin may not see the plans of members, and when they cannot be read.
   */
  memberLevels(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<readonly PointsLevel[] | null>;
  /** The names of these admins; one that cannot be named is absent. */
  adminNames(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, string>>;
  /** The admins who count as one of two for a change of a limit; null when they cannot be read. */
  settledAdmins(context: CallContext): Promise<readonly Id<'Account'>[] | null>;
}

export const PROGRAM_PEERS = Symbol('PROGRAM_PEERS');

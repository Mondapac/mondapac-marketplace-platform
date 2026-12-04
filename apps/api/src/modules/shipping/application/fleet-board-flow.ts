import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { FLEET_CODES, type FleetCode } from '../domain/fleet';
import {
  FLEET_BOARD_RANGES,
  fleetBoardRows,
  type FleetBoardRange,
  type FleetBoardRow,
} from '../domain/fleet-board';
import type { ShippingDependencies } from './shipping-dependencies';

export type FleetBoardFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'shipping.unavailable' };

export interface FleetBoardView {
  readonly range: FleetBoardRange;
  /** The start of the period (the start of the Market's day, or seven days back). */
  readonly since: string;
  /** The Market's limit of "No update" (minutes). */
  readonly noUpdateMinutes: number;
  readonly fleets: readonly (FleetBoardRow & { readonly displayName: string })[];
}

/**
 * `view-fleet-board`: how each fleet's deliveries are going, for the admin Fleet board. One
 * read-only unit over shipping's own bookings and webhook events (no other module's data). The
 * test fleet only shows where the Market enables it; every real fleet shows, enabled or not, so
 * an inactive one is named as such and never counted as zero.
 */
export async function viewFleetBoard(
  deps: Pick<
    ShippingDependencies,
    'unitOfWork' | 'bookings' | 'fleets' | 'carrierPolicy' | 'policy' | 'clock'
  >,
  context: CallContext,
  input: { readonly range?: unknown },
): Promise<Result<FleetBoardView, FleetBoardFailure>> {
  const range: FleetBoardRange | null =
    input?.range === undefined
      ? 'today'
      : (FLEET_BOARD_RANGES.find((value) => value === input.range) ?? null);
  if (range === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'range', code: 'invalid' }] });
  }
  const { market } = context;
  const now = deps.clock.now();
  const since =
    range === 'today'
      ? now.toZonedDateTimeISO(deps.policy.timeZone(market)).startOfDay().toInstant()
      : now.subtract({ hours: 168 });
  const noUpdateMinutes = deps.policy.fleetNoUpdateMinutes(market);
  const staleBefore = now.subtract({ minutes: noUpdateMinutes });
  const fleets = FLEET_CODES.map((fleet): { fleet: FleetCode; enabled: boolean } => ({
    fleet,
    enabled: deps.fleets.get(fleet)?.capabilities(market) != null,
  })).filter(({ fleet, enabled }) => fleet !== 'fake_test' || enabled);
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.bookings.fleetBoardData(market, since)),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'shipping.unavailable' });
  const rows = fleetBoardRows({
    fleets,
    bookings: read.value.bookings,
    feed: read.value.feed,
    since,
    staleBefore,
  });
  return ok({
    range,
    since: since.toString(),
    noUpdateMinutes,
    fleets: rows.map((row) => ({
      ...row,
      displayName: deps.carrierPolicy.fleetDisplayName(market, row.fleet),
    })),
  });
}

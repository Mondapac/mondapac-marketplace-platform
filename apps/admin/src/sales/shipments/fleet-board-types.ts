// The answer of the Fleet board route (apps/api fleet-board.controller.ts).

export const FLEET_BOARD_PERMISSION = 'shipping.carrier-delivery.view';
export const FLEET_BOARD_HREF = '/shipments/fleet-board';

export const RANGES = ['today', '7d'] as const;
export type Range = (typeof RANGES)[number];

export interface FleetBoardRow {
  readonly fleet: string;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly shipments: number;
  readonly active: number;
  readonly problems: number;
  readonly noUpdate: number;
  readonly medianBookedToDeliveredMinutes: number | null;
  readonly feed: 'webhook' | 'poll';
  readonly lastFeedAt: string | null;
}

export interface FleetBoard {
  readonly range: Range;
  readonly since: string;
  readonly noUpdateMinutes: number;
  readonly fleets: readonly FleetBoardRow[];
}

/** What a row shows: a fleet that is off, one with nothing to show, or the numbers. */
export type RowState = 'inactive' | 'empty' | 'numbers';

export function rowState(row: FleetBoardRow): RowState {
  if (!row.enabled) return 'inactive';
  // Nothing booked in the period and nothing open: the numbers would only be zeros.
  if (row.shipments === 0 && row.active === 0 && row.problems === 0) return 'empty';
  return 'numbers';
}

/** Whole minutes as "45 min" or "2 h 05 min"; null as null. */
export function durationParts(minutes: number | null): { hours: number; minutes: number } | null {
  if (minutes === null) return null;
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

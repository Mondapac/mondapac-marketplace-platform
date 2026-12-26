import type { Fulfilment } from './order';

// The one definition of where a seller order (a part of a buyer's order) stands in fulfilment. The
// admin Shipments list and the admin Orders list both read it: the TypeScript rule here and the
// matching Prisma `where` in `infrastructure/fulfilment-stage-where.ts` change together, and no
// other file keeps a copy of either.

/**
 * Where a part stands: `awaiting-acceptance` (paid, the seller has neither accepted nor rejected
 * it), `to-prepare` (accepted, not ready), `ready` (ready, not handed over), `shipped`,
 * `delivered`, `cancelled` (cancelled before it was shipped: by an admin, the seller's reject, the
 * buyer, or the platform at a deadline) and `refunded` (not cancelled, but refunded in full before
 * it was shipped, as Mark unavailable of every line leaves it).
 */
export const SHIPMENT_STAGES = [
  'awaiting-acceptance',
  'to-prepare',
  'ready',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;
export type ShipmentStage = (typeof SHIPMENT_STAGES)[number];

/** What the stage of a part is read from. */
export interface FulfilmentStageFacts {
  readonly fulfilment: Fulfilment;
  readonly acceptedAt: unknown;
  readonly readyAt: unknown;
  readonly cancelledAt: unknown;
  /** Refunded in full while still to ship (the stored flag; the amounts say the same). */
  readonly refundedInFull: boolean;
}

/**
 * The stage of a part. A cancellation wins over everything still to ship (a cancelled pickup can
 * be ready), then a full refund; an unaccepted part waits for its seller.
 */
export function fulfilmentStage(part: FulfilmentStageFacts): ShipmentStage {
  if (part.fulfilment === 'delivered') return 'delivered';
  if (part.fulfilment === 'shipped') return 'shipped';
  if (part.cancelledAt !== null) return 'cancelled';
  if (part.refundedInFull) return 'refunded';
  if (part.readyAt !== null) return 'ready';
  return part.acceptedAt === null ? 'awaiting-acceptance' : 'to-prepare';
}

/**
 * The stage filter of the admin Orders list: three groups and the chips inside them (design
 * "Shipments and Orders", section 3). A row is one buyer order; in an open group (`needs-action`,
 * `in-progress`) an order matches when AT LEAST ONE of its parts is in the stage, so one order can
 * sit in two chips. `closed` and its chips match only an order whose parts are ALL closed and that
 * was paid or cancelled; an order nobody paid has no part to close and is only `awaiting-payment`
 * or `cancelled`.
 */
export const ORDER_STAGE_GROUPS = ['needs-action', 'in-progress', 'closed'] as const;
export const ORDER_STAGE_CHIPS = [
  // Needs action
  'awaiting-acceptance',
  'pickup-waiting',
  'courier-problems',
  'cost-over-cap',
  // In progress
  'awaiting-payment',
  'to-prepare',
  'ready',
  'shipped',
  // Closed
  'delivered',
  'cancelled',
  'refunded',
] as const;
export const ORDER_STAGES = [...ORDER_STAGE_GROUPS, ...ORDER_STAGE_CHIPS] as const;
export type OrderStageGroup = (typeof ORDER_STAGE_GROUPS)[number];
export type OrderStageChip = (typeof ORDER_STAGE_CHIPS)[number];
export type OrderStage = (typeof ORDER_STAGES)[number];

/**
 * Orders per stage (an order is counted once in every stage it matches, so the chips need not add
 * up to `all`). `all` is every order of the Market, paid or not.
 */
export type OrderStageCounts = Readonly<Record<OrderStage | 'all', number>>;

export const NO_ORDER_STAGE_COUNTS: OrderStageCounts = Object.fromEntries(
  [...ORDER_STAGES, 'all'].map((stage) => [stage, 0]),
) as OrderStageCounts;

/** The open stages the admin dashboard counts, in the order an order goes through them. */
export const IN_PROGRESS_STAGES = [
  'awaiting-acceptance',
  'to-prepare',
  'ready',
  'pickup-waiting',
  'shipped',
] as const satisfies readonly OrderStageChip[];
export type InProgressStage = (typeof IN_PROGRESS_STAGES)[number];

/**
 * Orders per open stage. As on the chips, an order with parts at several stages is counted at each,
 * and a ready pickup is at `ready` and at `pickup-waiting`: the numbers do not add up to a total.
 */
export type OrdersInProgress = Readonly<Record<InProgressStage, number>>;

import { attentionWhere } from '../domain/delivery-method';
import type { CourierTab, PickupTab } from '../domain/admin-shipment-list';
import type { InProgressStage, OrderStage, ShipmentStage } from '../domain/fulfilment-stage';

// The Prisma `where` of a part's stage (`fulfilmentStage` in domain/fulfilment-stage.ts is the same
// rule in TypeScript) and of the admin Orders stage chips built from it. The admin Shipments list
// and the admin Orders list both read this file; neither keeps a copy.

/**
 * The WHERE of one stage of a part: a cancellation wins over everything still to ship, then a
 * refund in full (kept beside the refunded gross, CHECK); an unaccepted part waits for its seller.
 * The to-ship stages carry `fulfilment = 'to-ship'` so that they read the to-ship partial index (a
 * CHECK keeps `cancelled_at` on to-ship seller orders only). It does not say the part is PAID: the
 * Shipments list adds that itself, and the Orders chips through {@link PAID_PART}.
 */
export function stageWhere(stage: ShipmentStage): object {
  const open = { fulfilment: 'to-ship', cancelledAt: null, refundedInFull: false };
  switch (stage) {
    case 'awaiting-acceptance':
      return { ...open, acceptedAt: null, readyAt: null };
    case 'to-prepare':
      return { ...open, acceptedAt: { not: null }, readyAt: null };
    case 'ready':
      return { ...open, readyAt: { not: null } };
    case 'cancelled':
      return { fulfilment: 'to-ship', cancelledAt: { not: null } };
    case 'refunded':
      return { fulfilment: 'to-ship', cancelledAt: null, refundedInFull: true };
    case 'shipped':
      return { fulfilment: 'shipped' };
    default:
      return { fulfilment: 'delivered' };
  }
}

/**
 * The courier tabs of the admin Shipments list (Fulfilment phase 5): the part's delivery by fleet
 * stage. Only parts that have or need a courier (not a pickup). The tabs split the courier parts: a
 * part with a delivery problem is in `problems` whatever its stage, then `waiting` (ready, no
 * courier booked), `booked` (a booking exists, not picked up) and `on-the-way` (picked up) have no
 * problem, and `delivered`. A part not yet ready that nobody booked is only in `all`.
 * `courier_booked_at` is ordering's own record of shipping's `booked` answer (never a join).
 */
export function courierWhere(tab: CourierTab): object {
  const courier = { deliveryMethod: { not: 'pickup' } };
  const calm = { deliveryAttention: null };
  switch (tab) {
    case 'problems':
      return { AND: [courier, attentionWhere('any')] };
    case 'waiting':
      return { AND: [courier, stageWhere('ready'), calm, { courierBookedAt: null }] };
    case 'booked':
      return {
        AND: [courier, stageOpenToShip, calm, { courierBookedAt: { not: null } }],
      };
    case 'on-the-way':
      return { AND: [courier, { fulfilment: 'shipped' }, calm] };
    case 'delivered':
      return { AND: [courier, { fulfilment: 'delivered' }] };
    default:
      return courier;
  }
}

/**
 * The pickup tabs of the admin Pickups list (Fulfilment phase 5): only parts whose delivery method
 * is `pickup`. `waiting` is a ready pickup nobody collected; `collected` is a handed-over one
 * (`delivered`); `uncollected` is one the platform cancelled for want of collection.
 */
export function pickupWhere(tab: PickupTab): object {
  const pickup = { deliveryMethod: 'pickup' };
  switch (tab) {
    case 'waiting':
      return { AND: [pickup, stageWhere('ready')] };
    case 'collected':
      return { AND: [pickup, { fulfilment: 'delivered' }] };
    case 'uncollected':
      return { AND: [pickup, stageWhere('cancelled'), { cancelKind: 'uncollected' }] };
    default:
      return pickup;
  }
}

const stageOpenToShip = { fulfilment: 'to-ship', cancelledAt: null, refundedInFull: false };

/**
 * "Cost over cap": flagged by shipping's event and still open. A part that is delivered, cancelled
 * or refunded in full is done, so the flag no longer asks for a look. Not a courier problem.
 */
export const costOverCapWhere = {
  fallbackOverCapAt: { not: null },
  fulfilment: { not: 'delivered' },
  cancelledAt: null,
  refundedInFull: false,
};

/** A seller order of an order that was paid (`paid_at` is set exactly when the order is confirmed). */
const PAID_PART = { paidAt: { not: null } };

/** A part that is not closed yet: still to ship (and not cancelled or refunded in full) or shipped. */
const OPEN_PART = {
  OR: [
    { fulfilment: 'shipped' },
    { fulfilment: 'to-ship', cancelledAt: null, refundedInFull: false },
  ],
};

const part = (stage: ShipmentStage) => ({ AND: [PAID_PART, stageWhere(stage)] });
const PICKUP_WAITING = { AND: [PAID_PART, stageWhere('ready'), { deliveryMethod: 'pickup' }] };
const COURIER_PROBLEMS = { AND: [PAID_PART, attentionWhere('any')] };
const COST_OVER_CAP = { AND: [PAID_PART, costOverCapWhere] };

/** One way to match: the order's own condition and the condition one of its parts must meet. */
interface Leaf {
  readonly order: object;
  readonly part: object | null;
}

/** Every part of the order is closed, and the order was paid: a delivered, refunded or cancelled one. */
const ALL_PARTS_CLOSED = { status: 'confirmed', sellerOrders: { some: {}, none: OPEN_PART } };

const IN_PROGRESS_PARTS: Readonly<Record<InProgressStage, object>> = {
  'awaiting-acceptance': part('awaiting-acceptance'),
  'to-prepare': part('to-prepare'),
  ready: part('ready'),
  'pickup-waiting': PICKUP_WAITING,
  shipped: part('shipped'),
};

const LEAVES: Readonly<
  Record<Exclude<OrderStage, 'needs-action' | 'in-progress' | 'closed'>, Leaf>
> = {
  'awaiting-acceptance': { order: {}, part: IN_PROGRESS_PARTS['awaiting-acceptance'] },
  'pickup-waiting': { order: {}, part: IN_PROGRESS_PARTS['pickup-waiting'] },
  'courier-problems': { order: {}, part: COURIER_PROBLEMS },
  'cost-over-cap': { order: {}, part: COST_OVER_CAP },
  'awaiting-payment': { order: { status: 'pending-payment' }, part: null },
  'to-prepare': { order: {}, part: IN_PROGRESS_PARTS['to-prepare'] },
  ready: { order: {}, part: IN_PROGRESS_PARTS.ready },
  shipped: { order: {}, part: IN_PROGRESS_PARTS.shipped },
  // Every part that was not cancelled is delivered, and one is.
  delivered: {
    order: {
      status: 'confirmed',
      sellerOrders: { none: { fulfilment: { not: 'delivered' }, cancelledAt: null } },
    },
    part: part('delivered'),
  },
  refunded: { order: ALL_PARTS_CLOSED, part: part('refunded') },
  // Never paid and cancelled (expired, failed, superseded), or paid and every part cancelled.
  cancelled: { order: {}, part: null },
};

const CANCELLED_ORDER = {
  OR: [
    { status: 'cancelled' },
    { status: 'confirmed', sellerOrders: { some: {}, none: { cancelledAt: null } } },
  ],
};

/** The leaves each group is the union of. */
const GROUPS: Readonly<Record<'needs-action' | 'in-progress' | 'closed', readonly OrderStage[]>> = {
  'needs-action': ['awaiting-acceptance', 'pickup-waiting', 'courier-problems', 'cost-over-cap'],
  'in-progress': ['awaiting-payment', 'to-prepare', 'ready', 'shipped'],
  closed: ['delivered', 'cancelled', 'refunded'],
};

/** The leaf's WHERE with the list's own part filters inside the SAME `some` (never a second one). */
function leafWhere(leaf: Leaf, partFilter: object | null): object {
  const conditions = [leaf.part, partFilter].filter((c): c is object => c !== null);
  return {
    AND: [
      leaf.order,
      ...(conditions.length === 0 ? [] : [{ sellerOrders: { some: { AND: conditions } } }]),
    ],
  };
}

/** The leaves of a stage. `cancelled` is two ways (never paid, or all parts cancelled). */
function leavesOf(stage: Exclude<OrderStage, 'needs-action' | 'in-progress' | 'closed'>): Leaf[] {
  return stage === 'cancelled' ? [{ order: CANCELLED_ORDER, part: null }] : [LEAVES[stage]];
}

/**
 * The WHERE of an Orders stage over the Market's orders. `partFilter` is what the list asks of a
 * part (method, attention, who cancelled, seller, times...): it joins the stage's own part
 * condition inside ONE `sellerOrders.some`, so two different parts can never satisfy the two
 * halves. Null `stage` is "All": every order, however far it got.
 */
export function orderStageWhere(stage: OrderStage | null, partFilter: object | null): object {
  if (stage === null) return leafWhere({ order: {}, part: null }, partFilter);
  const chips =
    stage === 'needs-action' || stage === 'in-progress' || stage === 'closed'
      ? GROUPS[stage]
      : [stage];
  const leaves = chips.flatMap((chip) =>
    leavesOf(chip as Exclude<OrderStage, 'needs-action' | 'in-progress' | 'closed'>),
  );
  return leaves.length === 1
    ? leafWhere(leaves[0]!, partFilter)
    : { OR: leaves.map((leaf) => leafWhere(leaf, partFilter)) };
}

/**
 * What one part must meet for its order to be on the chip of an in-progress stage. These chips ask
 * nothing of the order itself, so the orders on the chip are the distinct orders of such parts: the
 * count can read `seller_orders` alone (`ordersInProgress`).
 */
export const inProgressPartWhere = (stage: InProgressStage): object => IN_PROGRESS_PARTS[stage];

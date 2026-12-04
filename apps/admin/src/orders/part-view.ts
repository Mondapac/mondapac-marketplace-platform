// What the Orders list shows of an order's seller parts: the Sellers badges, the part the order's
// next step and step bar are read from, and the next deadline. Pure rules over the list API's
// `parts` (design "Shipments and Orders", section 3): an order is a row, each part a badge.

import type { Tab } from './orders-query.ts';
import type { AdminOrderPart, AdminOrderRow, SellerPart } from './types.ts';

export const KNOWN_STAGES = [
  'awaiting-acceptance',
  'to-prepare',
  'ready',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;
export type PartStage = (typeof KNOWN_STAGES)[number];

/** What a badge says about a part: its delivery problem, else its stage, else "awaiting payment". */
export type PartState =
  | { readonly kind: 'problem'; readonly code: string }
  | { readonly kind: 'stage'; readonly stage: PartStage }
  | { readonly kind: 'unpaid' }
  | { readonly kind: 'unknown' };

export function stateOf(part: AdminOrderPart): PartState {
  if (part.deliveryAttention !== null) return { kind: 'problem', code: part.deliveryAttention };
  if (part.stage === null) return { kind: 'unpaid' };
  const stage = KNOWN_STAGES.find((value) => value === part.stage);
  return stage === undefined ? { kind: 'unknown' } : { kind: 'stage', stage };
}

/** Whether the part is the reason the order is in the chip on show (All highlights nothing). */
export function inChip(part: AdminOrderPart, tab: Tab): boolean {
  switch (tab) {
    case 'all':
      return false;
    case 'awaiting-payment':
      return part.stage === null;
    case 'pickup-waiting':
      return part.stage === 'ready' && part.deliveryMethod === 'pickup';
    case 'courier-problems':
      return part.deliveryAttention !== null;
    case 'cost-over-cap':
      return part.costOverCap;
    default:
      return part.stage === tab;
  }
}

/** The most urgent stage first: the part an admin should look at before the others. */
const URGENCY: Readonly<Record<string, number>> = {
  'awaiting-acceptance': 1,
  ready: 2,
  'to-prepare': 3,
  shipped: 4,
};

/**
 * The part the row's next step and steps are read from: a part with a delivery problem, then one
 * over the cost cap, then one in the chip on show, then the most urgent stage, then the first.
 */
export function leadPart(parts: readonly AdminOrderPart[], tab: Tab): AdminOrderPart | null {
  const rank = (part: AdminOrderPart): number => {
    if (part.deliveryAttention !== null) return 0;
    if (part.costOverCap) return 1;
    if (inChip(part, tab)) return 2;
    return 3 + (URGENCY[part.stage ?? ''] ?? 9);
  };
  let best: AdminOrderPart | null = null;
  for (const part of parts) {
    if (best === null || rank(part) < rank(best)) best = part;
  }
  return best;
}

/** How many badges a row shows before "+N": two parts at most unless one needs to be seen. */
export const VISIBLE_PARTS = 2;

/**
 * The parts whose badges are shown, in order position. Up to two parts are always shown; with more,
 * a part with a delivery problem or in the chip on show stays visible (a problem part is never
 * hidden), and the rest go behind "+N".
 */
export function visibleParts(
  parts: readonly AdminOrderPart[],
  tab: Tab,
): { readonly shown: readonly AdminOrderPart[]; readonly hidden: readonly AdminOrderPart[] } {
  if (parts.length <= VISIBLE_PARTS) return { shown: parts, hidden: [] };
  const must = new Set(
    parts.filter((part) => part.deliveryAttention !== null || inChip(part, tab)),
  );
  const shown = new Set(must);
  for (const part of parts) {
    if (shown.size >= VISIBLE_PARTS) break;
    shown.add(part);
  }
  return {
    shown: parts.filter((part) => shown.has(part)),
    hidden: parts.filter((part) => !shown.has(part)),
  };
}

export type NextStep =
  | 'check-delivery'
  | 'review-cost'
  | 'wait-seller'
  | 'wait-buyer-collect'
  | 'wait-courier'
  | 'wait-prepare'
  | 'on-the-way'
  | 'wait-payment'
  | 'none';

/** What the order waits for, from its lead part. (Actions on a part come with the delivery section.) */
export function nextStepOf(lead: AdminOrderPart | null): NextStep {
  if (lead === null) return 'none';
  if (lead.deliveryAttention !== null) return 'check-delivery';
  if (lead.costOverCap) return 'review-cost';
  switch (lead.stage) {
    case null:
      return 'wait-payment';
    case 'awaiting-acceptance':
      return 'wait-seller';
    case 'ready':
      return lead.deliveryMethod === 'pickup' ? 'wait-buyer-collect' : 'wait-courier';
    case 'to-prepare':
      return 'wait-prepare';
    case 'shipped':
      return 'on-the-way';
    default:
      return 'none';
  }
}

/** The nearest open deadline of the row and which kind it is (the part it belongs to decides). */
export function deadlineOf(
  row: Pick<AdminOrderRow, 'parts' | 'nextDeadline'>,
): { readonly at: string; readonly kind: 'accept-by' | 'collect-by' } | null {
  if (row.nextDeadline === null) return null;
  const at = Date.parse(row.nextDeadline);
  const owner = row.parts.find(
    (part) =>
      (part.acceptBy !== null && Date.parse(part.acceptBy) === at) ||
      (part.collectBy !== null && Date.parse(part.collectBy) === at),
  );
  const kind =
    owner !== undefined && owner.collectBy !== null && Date.parse(owner.collectBy) === at
      ? 'collect-by'
      : 'accept-by';
  return { at: row.nextDeadline, kind };
}

/** The full seller part the list API sent for a badge (its times feed the step bar). */
export const fullPartOf = (
  row: Pick<AdminOrderRow, 'sellerOrders'>,
  part: AdminOrderPart,
): SellerPart | null =>
  row.sellerOrders.find((candidate) => candidate.sellerOrderId === part.sellerOrderId) ?? null;

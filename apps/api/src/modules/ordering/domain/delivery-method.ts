import { Temporal } from '@mondapac/shared-kernel';

// The buyer's delivery method per seller order (delivery models, package 1). The buyer picks it
// at checkout; the seller has no say in the method or the provider and never delivers. The
// platform picks the provider per order from the method and the fleet status. Instants are UTC
// (ADR-0005); the window is compared as instants only.

/**
 * `pickup`: in person. `instant`: under 2 hours. `same_day`: before a cut-off. `scheduled`: a
 * future window the buyer chose.
 */
export const DELIVERY_METHODS = ['pickup', 'instant', 'same_day', 'scheduled'] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

/** The method of orders that name none (also the backfill of orders placed before this field). */
export const DEFAULT_DELIVERY_METHOD: DeliveryMethod = 'instant';

/** The window of a scheduled delivery: UTC instants, `end` after `start`. */
export interface DeliveryWindow {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

/** One seller order's method with its window (`scheduled` only; null for every other method). */
export interface DeliveryChoice {
  readonly method: DeliveryMethod;
  readonly window: DeliveryWindow | null;
  /**
   * The id of the delivery quote the buyer saw (never a price): checkout charges that stored
   * quote while it holds, and tells the buyer when the price has moved. Absent for a pickup and
   * when the client names none.
   */
  readonly quoteId?: string | null;
}

/**
 * When a carrier is booked for a method: once the seller accepts the order, when the seller marks
 * it ready, or never.
 */
export type BookingMoment = 'acceptance' | 'ready' | 'never';

/**
 * Scheduled is booked for the chosen window once its seller accepts the order (seller accept flow,
 * owner decision of 30 Nov 2026: a rejected or cancelled order never books a courier); where the
 * Market's acceptance step is off, the order is accepted at payment and so booked then. Instant
 * and same day are booked when the seller marks the order ready; a pickup never books a carrier.
 */
export function bookingMomentOf(method: DeliveryMethod): BookingMoment {
  switch (method) {
    case 'scheduled':
      return 'acceptance';
    case 'instant':
    case 'same_day':
      return 'ready';
    case 'pickup':
      return 'never';
  }
}

const instantOf = (value: unknown): Temporal.Instant | null => {
  if (typeof value !== 'string') return null;
  try {
    return Temporal.Instant.from(value);
  } catch {
    return null;
  }
};

type Field = { path: string; code: string };

const QUOTE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Parses the `deliveryMethods` of a checkout: absent, or an object of seller id to
 * `{ method, windowStart?, windowEnd? }`. `scheduled` needs both instants, the start after
 * `now` and the end after the start; every other method takes no window. An unknown method,
 * a missing or malformed window and an extra key are refused whole, naming the path. Seller ids
 * are checked by the caller against the order's sellers.
 */
export function parseDeliveryChoices(
  value: unknown,
  now: Temporal.Instant,
): { ok: true; choices: ReadonlyMap<string, DeliveryChoice> } | { ok: false; fields: Field[] } {
  if (value === undefined || value === null) return { ok: true, choices: new Map() };
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, fields: [{ path: 'deliveryMethods', code: 'type' }] };
  }
  const entries = Object.entries(value);
  if (entries.length > 50)
    return { ok: false, fields: [{ path: 'deliveryMethods', code: 'size' }] };
  const choices = new Map<string, DeliveryChoice>();
  const fields: Field[] = [];
  for (const [sellerId, raw] of entries) {
    const path = `deliveryMethods.${Array.from(sellerId).slice(0, 40).join('')}`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      fields.push({ path, code: 'type' });
      continue;
    }
    const entry = raw as Record<string, unknown>;
    const extra = Object.keys(entry).find(
      (key) =>
        key !== 'method' && key !== 'windowStart' && key !== 'windowEnd' && key !== 'quoteId',
    );
    if (extra !== undefined) {
      fields.push({ path: `${path}.field`, code: 'unknown-field' });
      continue;
    }
    const method = DELIVERY_METHODS.find((candidate) => candidate === entry.method);
    if (method === undefined) {
      fields.push({ path: `${path}.method`, code: 'value' });
      continue;
    }
    let quoteId: string | null = null;
    if (entry.quoteId !== undefined && entry.quoteId !== null) {
      if (method === 'pickup') {
        fields.push({ path: `${path}.quoteId`, code: 'not-allowed' });
        continue;
      }
      if (typeof entry.quoteId !== 'string' || !QUOTE_ID.test(entry.quoteId)) {
        fields.push({ path: `${path}.quoteId`, code: 'format' });
        continue;
      }
      quoteId = entry.quoteId;
    }
    if (method !== 'scheduled') {
      if (entry.windowStart !== undefined || entry.windowEnd !== undefined) {
        fields.push({ path: `${path}.window`, code: 'not-allowed' });
      } else choices.set(sellerId, { method, window: null, quoteId });
      continue;
    }
    const start = instantOf(entry.windowStart);
    const end = instantOf(entry.windowEnd);
    if (start === null) fields.push({ path: `${path}.windowStart`, code: 'format' });
    if (end === null) fields.push({ path: `${path}.windowEnd`, code: 'format' });
    if (start === null || end === null) continue;
    if (Temporal.Instant.compare(start, now) <= 0) {
      fields.push({ path: `${path}.windowStart`, code: 'past' });
    } else if (Temporal.Instant.compare(end, start) <= 0) {
      fields.push({ path: `${path}.windowEnd`, code: 'range' });
    } else choices.set(sellerId, { method, window: { start, end }, quoteId });
  }
  return fields.length > 0 ? { ok: false, fields } : { ok: true, choices };
}

/**
 * The platform-attention state of a seller order: why an admin must look at it. `no-carrier`:
 * no fleet can carry it; `carrier-unknown`: a fleet that cannot dedupe went quiet on the booking,
 * so it may exist; `cancel-unknown`: such a fleet refused a cancel, which does not say whether the
 * delivery is still booked.
 */
export type DeliveryAttention =
  'no-carrier' | 'carrier-unknown' | 'cancel-unknown' | 'carrier-exception' | 'carrier-cancelled';

/**
 * The attention values the carrier's own progress sets and clears: `carrier-exception` (a failed
 * or returned delivery) and `carrier-cancelled` (the fleet cancelled the booking). A later
 * delivery clears them; the other values stay until an admin acts.
 */
export const CARRIER_PROBLEM_ATTENTIONS: readonly DeliveryAttention[] = [
  'carrier-exception',
  'carrier-cancelled',
];

/**
 * The WHERE of a seller order that needs the platform's attention (Prisma `where`, `attention`
 * `any` or one value). A carrier problem on a seller order that was cancelled or refunded in full
 * is over: the money is back and nobody delivers, so it no longer needs action. The other reasons
 * stay (`cancel-unknown` is set because of a refund). Shared by the list filter, the tab counts and
 * the work queue so that the three never disagree.
 */
export function attentionWhere(attention: DeliveryAttention | 'any'): object {
  const problems = [...CARRIER_PROBLEM_ATTENTIONS];
  const open = { cancelledAt: null, refundedInFull: false };
  if (attention === 'any') {
    return {
      OR: [
        { deliveryAttention: { not: null, notIn: problems } },
        { deliveryAttention: { in: problems }, ...open },
      ],
    };
  }
  return CARRIER_PROBLEM_ATTENTIONS.includes(attention)
    ? { deliveryAttention: attention, ...open }
    : { deliveryAttention: attention };
}

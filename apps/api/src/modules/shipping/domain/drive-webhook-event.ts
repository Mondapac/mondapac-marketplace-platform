// The body of a Mondapac Drive delivery webhook (Drive's docs/notifications/webhooks.md, its
// notifications package; also docs/modules/shipping/carrier-mondapac-drive.md here):
//
//   { "id": "<event UUIDv7>", "type": "delivery.status-changed", "occurredAt": "<ISO instant>",
//     "marketId": "AU",
//     "data": { "deliveryId": "<uuid>", "externalReference": "<seller order uuid>",
//               "status": "PICKED_UP", "previousStatus": "AT_PICKUP", "reason": "<code>" } }
//
// Three types (`delivery.booked`, `delivery.status-changed`, `delivery.cancelled`) carry the
// delivery's status after the change; a change to DELIVERED also carries `proof`
// (`{ method: "pin" | "photo" | null, deliveredAt, attempt, temperatureCelsius | null }`).
// `delivery.delayed` carries `dueAt`, `estimatedArrivalAt` and `lateMinutes` instead; its status
// `DELAYED` is not a status of the delivery and is not read. Pure: the signature is checked on the
// raw bytes before this runs. Nothing else of the body is read.

import { Temporal } from '@mondapac/shared-kernel';
import { PROOF_METHODS, type DeliveryDelay, type HandoverProof } from './delivery-delay';
import type { FleetDeliveryStatus } from './fleet';

/** The webhook types that carry a delivery status. */
export const DRIVE_DELIVERY_EVENTS: readonly string[] = [
  'delivery.booked',
  'delivery.status-changed',
  'delivery.cancelled',
];

/** The webhook type of a delivery predicted late. Drive sends it only to a subscription naming it. */
export const DRIVE_DELAY_EVENT = 'delivery.delayed';

interface DriveDeliveryEvent {
  readonly eventId: string;
  readonly marketId: string;
  readonly deliveryId: string;
  readonly externalReference: string;
}

export type DriveProof = HandoverProof & { readonly deliveredAt: Temporal.Instant };

export interface DriveStatusChanged extends DriveDeliveryEvent {
  readonly status: string;
  /** When it happened at Drive; null when it cannot be read, which never refuses the status. */
  readonly occurredAt: Temporal.Instant | null;
  /** Only of a DELIVERED status, and only when it can be read. */
  readonly proof: DriveProof | null;
}

export interface DriveDelayed extends DriveDeliveryEvent {
  readonly delay: DeliveryDelay;
}

export type ParsedDriveWebhook =
  | { readonly kind: 'delivery'; readonly event: DriveStatusChanged }
  | { readonly kind: 'delayed'; readonly event: DriveDelayed }
  /** Another event type: acknowledged and dropped. */
  | { readonly kind: 'other' }
  | { readonly kind: 'invalid' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MARKET = /^[A-Z][A-Z0-9_]{1,7}$/;
const STATUS = /^[A-Z][A-Z_]{1,39}$/;
const TYPE = /^[a-z][a-z0-9.-]{1,99}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The body as JSON: strict UTF-8, one object; null otherwise. */
function json(payload: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T[0-9:.]{5,18}(?:Z|[+-]\d{2}:\d{2})$/;
/** The longest delay that can be stored, in minutes (about 69 days). */
const MAX_LATE_MINUTES = 100_000;
const MAX_ATTEMPT = 1_000;
const MAX_CELSIUS = 100;
/** How far from now a time of a delivery may lie. Farther ones may not even fit the database. */
const MAX_DISTANCE_HOURS = 366 * 24;

/** An instant no farther from `now` than a delivery can be; null otherwise. */
function instant(value: unknown, now: Temporal.Instant): Temporal.Instant | null {
  if (typeof value !== 'string' || !INSTANT.test(value)) return null;
  try {
    const at = Temporal.Instant.from(value);
    const limit = { hours: MAX_DISTANCE_HOURS };
    const near =
      Temporal.Instant.compare(at, now.subtract(limit)) >= 0 &&
      Temporal.Instant.compare(at, now.add(limit)) <= 0;
    return near ? at : null;
  } catch {
    return null;
  }
}

const notAfter = (at: Temporal.Instant | null, now: Temporal.Instant): Temporal.Instant | null =>
  at !== null && Temporal.Instant.compare(at, now) > 0 ? now : at;

const wholeIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** The proof of a DELIVERED body; null when absent or malformed, which never refuses the status. */
function proofOf(value: unknown, now: Temporal.Instant): DriveProof | null {
  if (!isObject(value)) return null;
  const method = value.method === null ? null : PROOF_METHODS.find((m) => m === value.method);
  const deliveredAt = instant(value.deliveredAt, now);
  const celsius = value.temperatureCelsius ?? null;
  if (method === undefined || deliveredAt === null || !wholeIn(value.attempt, 1, MAX_ATTEMPT)) {
    return null;
  }
  if (celsius !== null && !(typeof celsius === 'number' && Math.abs(celsius) <= MAX_CELSIUS)) {
    return null;
  }
  return {
    method,
    deliveredAt,
    attempt: value.attempt,
    temperatureCelsius: celsius === null ? null : Math.round(celsius * 10) / 10,
  };
}

/**
 * Reads a signed webhook body. Ids must be lower-case UUIDs; the status an upper-case code. An event
 * stamped later than `now` counts as told now, so a wrong clock cannot shut out the later ones.
 */
export function parseDriveWebhook(payload: Uint8Array, now: Temporal.Instant): ParsedDriveWebhook {
  const body = json(payload);
  if (body === null || typeof body.id !== 'string' || !UUID.test(body.id)) {
    return { kind: 'invalid' };
  }
  if (typeof body.type !== 'string' || !TYPE.test(body.type)) return { kind: 'invalid' };
  const delayed = body.type === DRIVE_DELAY_EVENT;
  if (!delayed && !DRIVE_DELIVERY_EVENTS.includes(body.type)) return { kind: 'other' };
  const data = body.data;
  if (
    typeof body.marketId !== 'string' ||
    !MARKET.test(body.marketId) ||
    !isObject(data) ||
    typeof data.deliveryId !== 'string' ||
    !UUID.test(data.deliveryId) ||
    typeof data.externalReference !== 'string' ||
    !UUID.test(data.externalReference)
  ) {
    return { kind: 'invalid' };
  }
  const about: DriveDeliveryEvent = {
    eventId: body.id,
    marketId: body.marketId,
    deliveryId: data.deliveryId,
    externalReference: data.externalReference,
  };
  if (delayed) {
    const dueAt = instant(data.dueAt, now);
    const estimatedArrivalAt = instant(data.estimatedArrivalAt, now);
    const reportedAt = notAfter(instant(body.occurredAt, now), now);
    const { lateMinutes } = data;
    if (
      dueAt === null ||
      estimatedArrivalAt === null ||
      reportedAt === null ||
      Temporal.Instant.compare(estimatedArrivalAt, dueAt) < 0 ||
      !wholeIn(lateMinutes, 0, MAX_LATE_MINUTES)
    ) {
      return { kind: 'invalid' };
    }
    return {
      kind: 'delayed',
      event: { ...about, delay: { dueAt, estimatedArrivalAt, lateMinutes, reportedAt } },
    };
  }
  if (typeof data.status !== 'string' || !STATUS.test(data.status)) return { kind: 'invalid' };
  return {
    kind: 'delivery',
    event: {
      ...about,
      status: data.status,
      occurredAt: notAfter(instant(body.occurredAt, now), now),
      proof: data.status === 'DELIVERED' ? proofOf(data.proof, now) : null,
    },
  };
}

/**
 * Drive's delivery status as the common fleet status (the pure `toFleetStatus` of this adapter).
 * An unknown word is null: it is taken as received and changes nothing.
 */
export function toFleetStatus(raw: string): FleetDeliveryStatus | null {
  switch (raw) {
    case 'SCHEDULED':
    case 'DISPATCHING':
      return 'pending';
    case 'ASSIGNED':
    case 'AT_PICKUP':
      return 'assigned';
    case 'PICKED_UP':
    case 'AT_DROPOFF':
      return 'picked_up';
    case 'DELIVERED':
      return 'delivered';
    case 'DELIVERY_FAILED':
      return 'failed';
    case 'RETURNING':
    case 'RETURNED':
      return 'returned';
    case 'CANCELLED':
      return 'cancelled';
    default:
      return null;
  }
}

// The test fleet (`fake_test`): its status words and the body of its status webhook. The test fleet
// is never a real carrier: it exists only outside production (shipping-providers.ts) and in a
// Market file written for tests. Its webhook lets an end-to-end test move a booking the way a real
// fleet's webhook would, across the API and the worker, which hold separate copies of the fake.
//
//   { "eventId": "<uuid>", "carrierReference": "fake-...", "status": "LOST" }
//
// Pure: the signature is checked on the raw bytes before this runs.

import type { FleetDeliveryStatus } from './fleet';

/** The words the test fleet reports, mapped by {@link fakeTestFleetStatus}. */
export const FAKE_TEST_STATUSES = [
  'QUEUED',
  'ASSIGNED',
  'ON_ROUTE',
  'DONE',
  'CANCELLED',
  'LOST',
] as const;
export type FakeTestStatus = (typeof FAKE_TEST_STATUSES)[number];

/** The test fleet's mapping of its own status words to the common fleet status. */
export function fakeTestFleetStatus(raw: string): FleetDeliveryStatus | null {
  switch (raw) {
    case 'QUEUED':
      return 'pending';
    case 'ASSIGNED':
      return 'assigned';
    case 'ON_ROUTE':
      return 'picked_up';
    case 'DONE':
      return 'delivered';
    case 'CANCELLED':
      return 'cancelled';
    case 'LOST':
      return 'failed';
    default:
      return null;
  }
}

export interface FakeTestStatusChanged {
  /** A UUID: the event's dedupe key in `shipping.carrier_events` as sent. */
  readonly eventId: string;
  readonly carrierReference: string;
  readonly status: FakeTestStatus;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The fake's own references: `fake-<external reference>` (and `-<n>` when it cannot dedupe). */
const REFERENCE = /^fake-[A-Za-z0-9-]{1,100}$/;

/** Reads a signed body: strict UTF-8 JSON with exactly the three fields; null otherwise. */
export function parseFakeTestWebhook(payload: Uint8Array): FakeTestStatusChanged | null {
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const { eventId, carrierReference, status, ...rest } = body as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return null;
  if (typeof eventId !== 'string' || !UUID.test(eventId)) return null;
  if (typeof carrierReference !== 'string' || !REFERENCE.test(carrierReference)) return null;
  const known = FAKE_TEST_STATUSES.find((word) => word === status);
  if (known === undefined) return null;
  return { eventId, carrierReference, status: known };
}

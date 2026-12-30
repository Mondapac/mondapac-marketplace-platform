import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, PendingEvent } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { CARRIER_BOOKING_REPOSITORY } from '../src/modules/shipping/application/ports/carrier-booking.repository';
import { FLEET_REGISTRY } from '../src/modules/shipping/application/ports/fleet-registry';
import { newBooking } from '../src/modules/shipping/domain/carrier-booking';
import type { FleetCapabilities } from '../src/modules/shipping/domain/fleet';
import { FAKE_TEST_WEBHOOK_STATUS } from '../src/modules/shipping/presentation/fake-test-webhook.controller';
import { CLOCK } from '../src/platform/clock/clock.module';
import { OUTBOX_WRITER } from '../src/platform/events/outbox-writer';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { ListRegistry, MemoryBookings } from './support/shipping-fakes';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// The test fleet's status webhook over HTTP (end-to-end tests outside production): the real
// guards, raw-body parser, controller, gate, use case and signature check; bookings and the outbox
// in memory. Without the secret, or with the test fleet off or absent, every request is 404.

const START = Temporal.Instant.from('2026-12-05T10:00:00Z');
const SECRET = 'e2e-fake-fleet-secret-0123456789abcdef';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER_ORDER = id<'SellerOrder'>(0x5a);
const REFERENCE = `fake-${SELLER_ORDER}`;
const codeOf = (res: request.Response) => (res.body as { code?: string }).code;

it('maps every refusal code of the test fleet webhook to its exact status', () => {
  expect(FAKE_TEST_WEBHOOK_STATUS).toEqual({
    'validation.failed': 400,
    'shipping.signature-invalid': 401,
    'shipping.fleet-off': 404,
    'shipping.carrier-delivery-not-found': 404,
    'access.unauthenticated': 401,
    'access.denied': 403,
    'access.seller-not-approved': 403,
    'access.unavailable': 503,
  });
});

describe.each(TEST_MARKETS)('test fleet webhook over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let bookings: MemoryBookings;
  let written: PendingEvent[];
  const clock = new FixedClock(START);
  const path = `/shipping/carriers/fake-test/webhook/${code}`;
  const withSecret = { NODE_ENV: 'test', FAKE_TEST_FLEET_WEBHOOK_SECRET: SECRET };

  /** `fleetOn`: a test fleet that is on; false: no test fleet in the registry. */
  const start = async (env: Record<string, string> = withSecret, fleetOn = true) => {
    bookings = new MemoryBookings();
    written = [];
    await bookings.insert(
      { marketId: code } as MarketContext,
      newBooking({
        id: id<'CarrierBooking'>(0xb1),
        sellerOrderId: SELLER_ORDER,
        orderId: id<'Order'>(0x0a),
        sellerId: id<'Seller'>(0x51),
        fleet: 'fake_test',
        carrierReference: REFERENCE,
        carrierStatus: 'QUEUED',
        now: START,
      }),
    );
    ({ app } = await createTestApp({
      env,
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(CARRIER_BOOKING_REPOSITORY)
          .useValue(bookings)
          .overrideProvider(OUTBOX_WRITER)
          .useValue({
            append: (_c: unknown, events: readonly PendingEvent[]) => {
              written.push(...events);
              return Promise.resolve();
            },
          })
          .overrideProvider(FLEET_REGISTRY)
          .useValue(
            new ListRegistry(
              fleetOn
                ? [
                    {
                      fleet: 'fake_test',
                      capabilities: () => ({ fleet: 'fake_test' }) as FleetCapabilities,
                      reachable: () => true,
                    } as never,
                  ]
                : [],
            ),
          ),
    }));
  };
  afterEach(async () => {
    await app?.close();
  });

  const bodyOf = (status: string, n = 1, reference = REFERENCE) =>
    JSON.stringify({
      eventId: `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
      carrierReference: reference,
      status,
    });
  const signed = (body: string, secret = SECRET) =>
    createHmac('sha256', secret).update(body).digest('hex');
  const post = (body: string, signature: string | null = signed(body)) => {
    let req = request(app.getHttpServer()).post(path).set('Content-Type', 'application/json');
    if (signature !== null) req = req.set('x-fake-test-signature', signature);
    return req.send(body);
  };
  const progress = () => [...bookings.rows.values()][0]?.progress;

  it('applies a signed event without a session or Origin, and a repeat once', async () => {
    await start();
    const body = bodyOf('LOST');

    const first = await post(body);
    const again = await post(body);

    expect([first.status, first.body]).toEqual([200, { received: true }]);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(again.status).toBe(200);
    expect(progress()).toBe('exception');
    expect(written.map((e) => e.type)).toEqual(['shipping.carrier-delivery-progressed.v1']);
  });

  it('answers 401 for a wrong or missing signature and 400 for a body that is not an event', async () => {
    await start();
    const body = bodyOf('DONE');

    for (const res of [await post(body, signed(body, `${SECRET}x`)), await post(body, null)]) {
      expect([res.status, res.body]).toEqual([
        401,
        { statusCode: 401, code: 'shipping.signature-invalid' },
      ]);
    }
    const invalid = await post(bodyOf('DELIVERED'));
    expect([invalid.status, codeOf(invalid)]).toEqual([400, 'validation.failed']);
    const unknown = await post(bodyOf('DONE', 2, `fake-${id<'SellerOrder'>(0x99)}`));
    expect([unknown.status, codeOf(unknown)]).toEqual([404, 'shipping.carrier-delivery-not-found']);
    expect(progress()).toBe('booked');
  });

  it('answers 404 to everything without the secret', async () => {
    await start({ NODE_ENV: 'test' });
    const body = bodyOf('DONE');
    for (const res of [await post(body), await post(body, signed(body)), await post(body, null)]) {
      expect([res.status, codeOf(res)]).toEqual([404, 'shipping.fleet-off']);
    }
    expect(progress()).toBe('booked');
  });

  it('answers 404 to everything without a test fleet, as in production', async () => {
    await start(withSecret, false);
    const body = bodyOf('DONE');
    for (const res of [await post(body), await post(body, 'garbage')]) {
      expect([res.status, codeOf(res)]).toEqual([404, 'shipping.fleet-off']);
    }
    expect(progress()).toBe('booked');
  });
});

import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  advanceBooking,
  delayBooking,
  isFinalProgress,
  newBooking,
  progressOfFleetStatus,
  safeTrackingUrl,
  type CarrierBooking,
} from './carrier-booking';
import { addressLineOf, parseCarrierStop } from './carrier-stop';
import { parseDriveWebhook, toFleetStatus } from './drive-webhook-event';
import { fulfilmentStrategyFor, REAL_TIME_DELIVERY, NO_CARRIER } from './real-time-delivery';

// The pure rules of the real-time carrier (SHP-02/03): Drive status to progress, forward-only
// progress, the strategy, the checks on a stop and on a webhook body. Market-free; the flows
// that use them run on AU and ZZ in carrier-flow.spec.ts.

const T0 = Temporal.Instant.from('2026-10-24T10:00:00Z');
const T1 = T0.add({ minutes: 5 });
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

const booking = (overrides: Partial<CarrierBooking> = {}): CarrierBooking => ({
  ...newBooking({
    id: id<'CarrierBooking'>(1),
    sellerOrderId: id<'SellerOrder'>(2),
    orderId: id<'Order'>(3),
    sellerId: id<'Seller'>(4),
    fleet: 'mondapac_drive',
    carrierReference: id(5),
    carrierStatus: 'SCHEDULED',
    now: T0,
  }),
  ...overrides,
});

describe("Drive's status words through the common fleet status", () => {
  it.each([
    ['SCHEDULED', 'pending', 'booked'],
    ['DISPATCHING', 'pending', 'booked'],
    ['ASSIGNED', 'assigned', 'booked'],
    ['AT_PICKUP', 'assigned', 'booked'],
    ['PICKED_UP', 'picked_up', 'picked-up'],
    ['AT_DROPOFF', 'picked_up', 'picked-up'],
    ['DELIVERED', 'delivered', 'delivered'],
    ['DELIVERY_FAILED', 'failed', 'exception'],
    ['RETURNING', 'returned', 'exception'],
    ['RETURNED', 'returned', 'exception'],
    ['CANCELLED', 'cancelled', 'cancelled'],
  ] as const)('maps %s to %s and progress %s', (raw, status, progress) => {
    expect(toFleetStatus(raw)).toBe(status);
    expect(progressOfFleetStatus(status)).toBe(progress);
  });

  it('knows no other word', () => {
    expect(toFleetStatus('TELEPORTED')).toBeNull();
    expect(toFleetStatus('picked_up')).toBeNull();
  });
});

describe('advanceBooking', () => {
  it('moves forward and raises the version', () => {
    const next = advanceBooking(
      booking(),
      { progress: 'picked-up', carrierStatus: 'PICKED_UP' },
      T1,
    );
    expect(next).toMatchObject({ progress: 'picked-up', carrierStatus: 'PICKED_UP', version: 2 });
    expect(next?.updatedAt).toEqual(T1);
  });

  it('keeps the progress but records a new status of the same rank', () => {
    expect(
      advanceBooking(booking(), { progress: 'booked', carrierStatus: 'ASSIGNED' }, T1),
    ).toMatchObject({ progress: 'booked', carrierStatus: 'ASSIGNED', version: 2 });
    expect(advanceBooking(booking(), { progress: 'booked', carrierStatus: 'SCHEDULED' }, T1)).toBe(
      null,
    );
  });

  it('never goes back, never leaves a final state, and ignores a cancel after pickup', () => {
    const pickedUp = booking({ progress: 'picked-up', carrierStatus: 'PICKED_UP' });
    expect(advanceBooking(pickedUp, { progress: 'booked', carrierStatus: 'ASSIGNED' }, T1)).toBe(
      null,
    );
    expect(
      advanceBooking(pickedUp, { progress: 'cancelled', carrierStatus: 'CANCELLED' }, T1),
    ).toBe(null);
    for (const final of ['delivered', 'exception', 'cancelled'] as const) {
      expect(isFinalProgress(final)).toBe(true);
      const done = booking({ progress: final, carrierStatus: 'X' });
      expect(advanceBooking(done, { progress: 'delivered', carrierStatus: 'DELIVERED' }, T1)).toBe(
        null,
      );
    }
    expect(
      advanceBooking(booking(), { progress: 'cancelled', carrierStatus: 'CANCELLED' }, T1),
    ).toMatchObject({ progress: 'cancelled' });
  });

  it('starts a booking of an unknown status as booked', () => {
    expect(booking({}).progress).toBe('booked');
    expect(newBooking({ ...booking(), carrierStatus: 'SOMETHING_NEW', now: T0 }).progress).toBe(
      'booked',
    );
  });
});

describe('fulfilmentStrategyFor', () => {
  const coverage = { serviceAreas: ['greater-brisbane', 'zz-central'] };
  it('is real-time only with a carrier and both ends in a served area', () => {
    expect(fulfilmentStrategyFor(coverage, 'greater-brisbane', 'greater-brisbane')).toBe(
      REAL_TIME_DELIVERY,
    );
    expect(fulfilmentStrategyFor(coverage, 'zz-central', 'zz-coast')).toBe(NO_CARRIER);
    expect(fulfilmentStrategyFor(coverage, null, 'zz-central')).toBe(NO_CARRIER);
    expect(fulfilmentStrategyFor(null, 'zz-central', 'zz-central')).toBe(NO_CARRIER);
    expect(fulfilmentStrategyFor({ serviceAreas: [] }, 'zz-central', 'zz-central')).toBe(
      NO_CARRIER,
    );
  });
});

describe('parseCarrierStop', () => {
  const stop = {
    contactName: ' Aisha Rahman ',
    contactPhone: '(04) 1234-5678',
    addressLines: ['12 Example Street', '', 'Sunnybank', 'QLD'],
    postcode: '4109',
    notes: 'Leave at\nthe door',
  };

  it('trims, drops empty lines and phone marks, and flattens line breaks in notes', () => {
    const parsed = parseCarrierStop(stop, 'dropoff');
    expect(parsed).toEqual({
      ok: true,
      stop: {
        contactName: 'Aisha Rahman',
        contactPhone: '04 12345678',
        addressLines: ['12 Example Street', 'Sunnybank', 'QLD'],
        postcode: '4109',
        locality: '',
        region: null,
        location: null,
        notes: 'Leave at the door',
      },
    });
    expect(parsed.ok && addressLineOf(parsed.stop)).toBe('12 Example Street, Sunnybank, QLD');
    expect(parseCarrierStop({ ...stop, notes: null, postcode: 'ZZ1 9AA' }, 'p')).toMatchObject({
      ok: true,
      stop: { notes: null, postcode: 'ZZ1 9AA' },
    });
  });

  it('keeps the locality, region and point of a saved address, and refuses a bad point', () => {
    expect(
      parseCarrierStop(
        { ...stop, locality: ' Sunnybank ', region: 'QLD', location: { lat: -27.58, lng: 153.06 } },
        'dropoff',
      ),
    ).toMatchObject({
      ok: true,
      stop: { locality: 'Sunnybank', region: 'QLD', location: { lat: -27.58, lng: 153.06 } },
    });
    expect(parseCarrierStop({ ...stop, location: { lat: 91, lng: 0 } }, 'dropoff')).toEqual({
      ok: false,
      fields: [{ path: 'dropoff.location', code: 'format' }],
    });
    expect(parseCarrierStop({ ...stop, locality: 'x'.repeat(121) }, 'dropoff')).toEqual({
      ok: false,
      fields: [{ path: 'dropoff.locality', code: 'format' }],
    });
  });

  it('names each bad field by its path only, never its value', () => {
    const parsed = parseCarrierStop(
      {
        contactName: 'x'.repeat(121),
        contactPhone: 'call me',
        addressLines: ['line\u0007one'],
        postcode: '<4109>',
        notes: 'n'.repeat(501),
      },
      'pickup',
    );
    expect(parsed).toEqual({
      ok: false,
      fields: [
        { path: 'pickup.contactName', code: 'format' },
        { path: 'pickup.contactPhone', code: 'format' },
        { path: 'pickup.addressLines', code: 'format' },
        { path: 'pickup.postcode', code: 'format' },
        { path: 'pickup.notes', code: 'format' },
      ],
    });
    expect(parseCarrierStop(null, 'd')).toMatchObject({ ok: false });
    expect(parseCarrierStop({ ...stop, addressLines: [] }, 'd')).toMatchObject({ ok: false });
    expect(parseCarrierStop({ ...stop, addressLines: Array(9).fill('a b c') }, 'd')).toMatchObject({
      ok: false,
    });
  });
});

describe('a second attempt after a failed one', () => {
  const failed = booking({
    progress: 'exception',
    carrierStatus: 'DELIVERY_FAILED',
    statusAt: T0,
    pickedUpAt: T0,
    delay: { dueAt: T0, estimatedArrivalAt: T1, lateMinutes: 5, reportedAt: T0 },
  });
  const LATER = T0.add({ seconds: 1 });
  const report = (
    progress: CarrierBooking['progress'],
    carrierStatus: string,
    occurredAt: Temporal.Instant | null,
  ) => advanceBooking(failed, { progress, carrierStatus, timed: { occurredAt } }, T1);

  it('goes on with what happened after the failure, without the delay of the first attempt', () => {
    expect(report('picked-up', 'PICKED_UP', LATER)).toMatchObject({
      progress: 'picked-up',
      carrierStatus: 'PICKED_UP',
      version: failed.version + 1,
      pickedUpAt: T0,
      delay: null,
    });
    expect(report('picked-up', 'AT_DROPOFF', LATER)?.progress).toBe('picked-up');
  });

  it('ignores a late copy of an older status, one without a time, and a cancellation', () => {
    expect(report('picked-up', 'AT_DROPOFF', T0)).toBeNull();
    expect(report('picked-up', 'PICKED_UP', null)).toBeNull();
    expect(report('booked', 'ASSIGNED', LATER)).toBeNull();
    expect(report('cancelled', 'CANCELLED', LATER)).toBeNull();
    expect(report('exception', 'DELIVERY_FAILED', T0)).toBeNull();
  });

  it('is delivered whenever the fleet says so, also when the steps between were lost', () => {
    for (const at of [LATER, T0, null]) {
      expect(report('delivered', 'DELIVERED', at)).toMatchObject({
        progress: 'delivered',
        deliveredAt: T1,
      });
    }
  });

  it('takes a newer failure or return, so an older second attempt cannot reopen it', () => {
    const again = report('exception', 'DELIVERY_FAILED', LATER)!;
    expect(again).toMatchObject({ progress: 'exception', statusAt: LATER });
    expect(report('exception', 'RETURNING', LATER)?.carrierStatus).toBe('RETURNING');
    const between = { occurredAt: LATER };
    expect(
      advanceBooking(
        again,
        { progress: 'picked-up', carrierStatus: 'PICKED_UP', timed: between },
        T1,
      ),
    ).toBeNull();
  });

  it('goes by the time at the fleet, in whatever order the events arrive', () => {
    // The failure is sent again by the fleet and arrives long after: the second pickup still counts.
    const late = { ...failed, updatedAt: T1.add({ hours: 1 }) };
    const pickup = {
      progress: 'picked-up',
      carrierStatus: 'PICKED_UP',
      timed: { occurredAt: LATER },
    } as const;
    expect(advanceBooking(late, pickup, T1)?.progress).toBe('picked-up');

    // The second pickup arrives before the failure: its time is kept, and the failure is old news.
    const moving = { ...failed, progress: 'picked-up', carrierStatus: 'PICKED_UP' } as const;
    const kept = advanceBooking(moving, pickup, T1)!;
    expect(kept).toEqual({ ...moving, statusAt: LATER, version: moving.version + 1 });
    const failure = {
      progress: 'exception',
      carrierStatus: 'DELIVERY_FAILED',
      timed: { occurredAt: T0 },
    } as const;
    expect(advanceBooking(kept, failure, T1)).toBeNull();
    expect(advanceBooking(moving, { ...failure, timed: { occurredAt: null } }, T1)).toMatchObject({
      progress: 'exception',
      statusAt: T0,
    });

    // A failure stored without its time: our own last change is the line.
    expect(advanceBooking({ ...failed, statusAt: null }, pickup, T1)?.progress).toBe('picked-up');
    expect(advanceBooking({ ...late, statusAt: null }, pickup, T1)).toBeNull();
  });

  it('never reopens a delivered or cancelled delivery, nor one of a fleet that does not try again', () => {
    for (const progress of ['delivered', 'cancelled'] as const) {
      const over = { ...failed, progress };
      for (const to of ['picked-up', 'delivered', 'exception'] as const) {
        const said = { progress: to, carrierStatus: 'X', timed: { occurredAt: LATER } };
        expect(advanceBooking(over, said, T1)).toBeNull();
      }
    }
    for (const to of ['picked-up', 'delivered'] as const) {
      expect(advanceBooking(failed, { progress: to, carrierStatus: 'X' }, T1)).toBeNull();
    }
  });
});

describe('parseDriveWebhook', () => {
  const parse = (payload: Uint8Array) => parseDriveWebhook(payload, T1);
  const event = (overrides: Record<string, unknown> = {}, data: Record<string, unknown> = {}) =>
    new TextEncoder().encode(
      JSON.stringify({
        id: '01990000-0000-7000-8000-0000000000e1',
        type: 'delivery.status-changed',
        occurredAt: '2026-10-24T10:00:00Z',
        marketId: 'ZZ',
        data: {
          deliveryId: '01990000-0000-7000-8000-0000000000d1',
          externalReference: '01990000-0000-7000-8000-0000000000a1',
          status: 'PICKED_UP',
          previousStatus: 'AT_PICKUP',
          ...data,
        },
        ...overrides,
      }),
    );

  it('reads the ids, the Market and the status of the three delivery types', () => {
    for (const type of ['delivery.booked', 'delivery.status-changed', 'delivery.cancelled']) {
      expect(parse(event({ type }))).toEqual({
        kind: 'delivery',
        event: {
          eventId: '01990000-0000-7000-8000-0000000000e1',
          marketId: 'ZZ',
          deliveryId: '01990000-0000-7000-8000-0000000000d1',
          externalReference: '01990000-0000-7000-8000-0000000000a1',
          status: 'PICKED_UP',
          occurredAt: T0,
          proof: null,
        },
      });
    }
    expect(parse(event({ occurredAt: T1.add({ hours: 24 }).toString() }))).toMatchObject({
      event: { occurredAt: T1 },
    });
    expect(parse(event({ occurredAt: 'soon' }))).toMatchObject({ event: { occurredAt: null } });
    expect(parse(event({ type: 'courier.location-updated' }))).toEqual({
      kind: 'other',
    });
  });

  const PROOF = {
    method: 'pin',
    deliveredAt: '2026-10-24T09:59:30.5Z',
    attempt: 2,
    temperatureCelsius: 3.46,
  };
  const proofOf = (payload: Uint8Array) => {
    const parsed = parse(payload);
    if (parsed.kind !== 'delivery') throw new Error(parsed.kind);
    return parsed.event.proof;
  };

  it('reads how a delivery was handed over, of a DELIVERED status only', () => {
    expect(proofOf(event({}, { status: 'DELIVERED', proof: PROOF }))).toEqual({
      method: 'pin',
      deliveredAt: Temporal.Instant.from('2026-10-24T09:59:30.5Z'),
      attempt: 2,
      temperatureCelsius: 3.5,
    });
    expect(
      proofOf(
        event(
          {},
          { status: 'DELIVERED', proof: { ...PROOF, method: null, temperatureCelsius: null } },
        ),
      ),
    ).toMatchObject({ method: null, temperatureCelsius: null });
    expect(proofOf(event({}, { proof: PROOF }))).toBeNull();
  });

  it.each([
    ['absent', undefined],
    ['null', null],
    ['a text', 'pin'],
    ['an unknown method', { ...PROOF, method: 'signature' }],
    ['no method', { ...PROOF, method: undefined }],
    ['no time', { ...PROOF, deliveredAt: 'yesterday' }],
    ['a time the database refuses', { ...PROOF, deliveredAt: '0000-01-01T00:00:00Z' }],
    ['a time it cannot give back', { ...PROOF, deliveredAt: '9999-12-31T23:59:59-05:00' }],
    ['attempt zero', { ...PROOF, attempt: 0 }],
    ['a text temperature', { ...PROOF, temperatureCelsius: '4' }],
    ['an impossible temperature', { ...PROOF, temperatureCelsius: 400 }],
  ])('takes the status without the proof when it is %s', (_label, proof) => {
    expect(proofOf(event({}, { status: 'DELIVERED', proof }))).toBeNull();
  });

  const DELAY = {
    status: 'DELAYED',
    dueAt: '2026-10-24T10:30:00Z',
    estimatedArrivalAt: '2026-10-24T10:55:00Z',
    lateMinutes: 25,
  };

  it('reads a delay as its own kind, never as a status', () => {
    expect(parse(event({ type: 'delivery.delayed' }, DELAY))).toEqual({
      kind: 'delayed',
      event: {
        eventId: '01990000-0000-7000-8000-0000000000e1',
        marketId: 'ZZ',
        deliveryId: '01990000-0000-7000-8000-0000000000d1',
        externalReference: '01990000-0000-7000-8000-0000000000a1',
        delay: {
          dueAt: Temporal.Instant.from(DELAY.dueAt),
          estimatedArrivalAt: Temporal.Instant.from(DELAY.estimatedArrivalAt),
          lateMinutes: 25,
          reportedAt: T0,
        },
      },
    });
    expect(toFleetStatus('DELAYED')).toBeNull();
  });

  it('counts a delay stamped in the future as told now, so it cannot shut out the next one', () => {
    const occurredAt = T1.add({ hours: 24 }).toString();
    expect(parse(event({ type: 'delivery.delayed', occurredAt }, DELAY))).toMatchObject({
      kind: 'delayed',
      event: { delay: { reportedAt: T1 } },
    });
  });

  it.each([
    ['no due time', { dueAt: undefined }, {}],
    ['a bad new time', { estimatedArrivalAt: '2026-13-40T99:00:00Z' }, {}],
    ['a part of a minute', { lateMinutes: 2.5 }, {}],
    ['a negative delay', { lateMinutes: -1 }, {}],
    ['a delay no column holds', { lateMinutes: 100_001 }, {}],
    ['no time of its own', {}, { occurredAt: undefined }],
    ['a due time the database refuses', { dueAt: '0000-01-01T00:00:00Z' }, {}],
    ['a new time it cannot give back', { estimatedArrivalAt: '9999-12-31T23:59:59-05:00' }, {}],
    ['a new time before the due one', { estimatedArrivalAt: '2026-10-24T00:00:00Z' }, {}],
  ])('refuses a delay with %s', (_label, data, body) => {
    expect(parse(event({ type: 'delivery.delayed', ...body }, { ...DELAY, ...data }))).toEqual({
      kind: 'invalid',
    });
  });

  it.each([
    ['not JSON', new TextEncoder().encode('{nope')],
    ['an array', new TextEncoder().encode('[]')],
    ['bad UTF-8', Uint8Array.from([0x7b, 0xff, 0x7d])],
    ['an upper-case id', event({ id: '01990000-0000-7000-8000-0000000000E1' })],
    ['a bad type', event({ type: 'Delivery!' })],
    ['a bad Market', event({ marketId: 'zz' })],
    ['no data', event({ data: null })],
    ['a bad reference', event({}, { externalReference: 'SO-1' })],
    ['a bad status', event({}, { status: 'picked up' })],
  ])('refuses %s', (_label, payload) => {
    expect(parse(payload)).toEqual({ kind: 'invalid' });
  });
});

describe('safeTrackingUrl', () => {
  it('keeps a plain https URL, re-serialised', () => {
    expect(safeTrackingUrl('https://Track.Example.com/d/abc?x=1')).toBe(
      'https://track.example.com/d/abc?x=1',
    );
  });
  it.each([
    null,
    undefined,
    42,
    '',
    'http://track.example.com/x',
    'javascript:alert(1)',
    'data:text/html,<b>',
    'ftp://x.example.com/a',
    '//x.example.com/a',
    '/relative',
    'https://user:pass@x.example.com/a',
    'https://x.example.com/' + 'a'.repeat(500),
    'not a url',
  ])('answers null for %p', (value) => {
    expect(safeTrackingUrl(value)).toBeNull();
  });
});

describe('delayBooking', () => {
  const delay = (reportedAt: Temporal.Instant, lateMinutes = 25) => ({
    dueAt: T0.add({ minutes: 30 }),
    estimatedArrivalAt: T0.add({ minutes: 30 + lateMinutes }),
    lateMinutes,
    reportedAt,
  });

  it('keeps the newest prediction, without touching the progress or the time of the last status', () => {
    const late = delayBooking(booking(), delay(T1))!;
    expect(late).toEqual({ ...booking(), delay: delay(T1), version: 2 });
    expect(delayBooking(late, delay(T1, 40))).toBeNull();
    expect(delayBooking(late, delay(T0, 40))).toBeNull();
    expect(delayBooking(late, delay(T1.add({ minutes: 1 }), 40))).toMatchObject({
      delay: { lateMinutes: 40 },
      version: 3,
    });
  });

  it.each(['delivered', 'exception', 'cancelled'] as const)(
    'changes nothing once %s',
    (progress) => {
      expect(delayBooking(booking({ progress }), delay(T1))).toBeNull();
    },
  );
});

describe('advanceBooking and the proof of delivery', () => {
  const NOW = Temporal.Instant.from('2026-10-25T10:00:00Z');
  const base = booking();
  const proofBooking = newBooking({
    id: base.id,
    sellerOrderId: base.sellerOrderId,
    orderId: base.orderId,
    sellerId: base.sellerId,
    fleet: 'uber_direct',
    carrierReference: 'del_abcdefgh',
    carrierStatus: 'PENDING',
    now: NOW,
  });

  it('records only the instant when the delivered report says a proof exists', () => {
    const booking = proofBooking;
    const later = NOW.add({ seconds: 60 });
    const delivered = advanceBooking(
      booking,
      { progress: 'delivered', carrierStatus: 'DELIVERED', proofOfDelivery: true },
      later,
    );
    expect(delivered?.podRecordedAt?.toString()).toBe(later.toString());
    expect(
      advanceBooking(booking, { progress: 'delivered', carrierStatus: 'DELIVERED' }, later)
        ?.podRecordedAt,
    ).toBeNull();
    expect(
      advanceBooking(
        booking,
        { progress: 'picked-up', carrierStatus: 'X', proofOfDelivery: true },
        later,
      )?.podRecordedAt,
    ).toBeNull();
  });

  it('keeps how it was handed over, and no proof instant without a PIN or a photo', () => {
    const deliveredAt = NOW.add({ seconds: 30 });
    const report = (method: 'photo' | null, progress: 'delivered' | 'picked-up' = 'delivered') =>
      advanceBooking(
        proofBooking,
        {
          progress,
          carrierStatus: 'X',
          proof: { method, deliveredAt, attempt: 1, temperatureCelsius: 4 },
        },
        NOW.add({ seconds: 60 }),
      );
    expect(report('photo')).toMatchObject({
      podRecordedAt: deliveredAt,
      proof: { method: 'photo', attempt: 1, temperatureCelsius: 4 },
    });
    expect(Object.keys(report('photo')!.proof!)).not.toContain('deliveredAt');
    expect(report(null)).toMatchObject({
      podRecordedAt: null,
      proof: { method: null, attempt: 1 },
    });
    expect(report('photo', 'picked-up')).toMatchObject({ podRecordedAt: null, proof: null });
  });

  it('starts a booking with the safe link and no proof or poll', () => {
    const withLink = newBooking({
      id: base.id,
      sellerOrderId: base.sellerOrderId,
      orderId: base.orderId,
      sellerId: base.sellerId,
      fleet: 'zoom2u',
      carrierReference: 'z1',
      carrierStatus: 'NEW',
      trackingUrl: 'http://insecure.example.com',
      now: NOW,
    });
    expect([withLink.trackingUrl, withLink.podRecordedAt, withLink.polledAt]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

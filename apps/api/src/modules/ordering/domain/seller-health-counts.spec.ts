import { Temporal } from '@mondapac/shared-kernel';
import {
  bucketSellerHealth,
  readyAgainstPromise,
  type AcceptRecord,
  type ReadyRecord,
} from './seller-health-counts';

const PAID = Temporal.Instant.from('2026-11-02T01:00:00Z');
const WINDOW = {
  start: Temporal.Instant.from('2026-11-02T05:00:00Z'),
  end: Temporal.Instant.from('2026-11-02T07:00:00Z'),
};

const record = (extra: Partial<ReadyRecord>): ReadyRecord => ({
  readyAt: PAID.add({ minutes: 30 }),
  acceptedAt: PAID,
  deliveryMethod: 'instant',
  deliveryWindow: null,
  readyPrepMinutes: 60,
  ...extra,
});

describe('readyAgainstPromise', () => {
  it('is late only after the ready-by time, not at it', () => {
    const by = PAID.add({ minutes: 60 });
    expect(
      readyAgainstPromise([
        record({ readyAt: by.subtract({ minutes: 1 }) }),
        record({ readyAt: by }),
        record({ readyAt: by.add({ minutes: 1 }) }),
      ]),
    ).toEqual({ ready: 3, lateReady: 1 });
  });

  it('counts the promise from the acceptance, not the payment (seller accept flow)', () => {
    // Accepted 20 minutes after payment: ready by 80 minutes after payment.
    const accepted = PAID.add({ minutes: 20 });
    expect(
      readyAgainstPromise([
        record({ acceptedAt: accepted, readyAt: PAID.add({ minutes: 70 }) }),
        record({ acceptedAt: accepted, readyAt: PAID.add({ minutes: 80 }) }),
        record({ acceptedAt: accepted, readyAt: PAID.add({ minutes: 81 }) }),
      ]),
    ).toEqual({ ready: 3, lateReady: 1 });
  });

  it('judges a scheduled order against its window start', () => {
    expect(
      readyAgainstPromise([
        record({ deliveryMethod: 'scheduled', deliveryWindow: WINDOW, readyAt: WINDOW.start }),
        record({
          deliveryMethod: 'scheduled',
          deliveryWindow: WINDOW,
          readyAt: WINDOW.start.add({ minutes: 5 }),
        }),
      ]),
    ).toEqual({ ready: 2, lateReady: 1 });
  });

  it('leaves out an order that carries no promise', () => {
    expect(
      readyAgainstPromise([
        record({ readyPrepMinutes: null, readyAt: PAID.add({ minutes: 600 }) }),
        record({}),
      ]),
    ).toEqual({ ready: 1, lateReady: 0 });
  });

  it('is empty for no orders', () => {
    expect(readyAgainstPromise([])).toEqual({ ready: 0, lateReady: 0 });
  });
});

/** An order accepted at `acceptedAt` against its target. */
const answer = (acceptedAt: Temporal.Instant, acceptTargetAt: Temporal.Instant): AcceptRecord => ({
  answeredAt: acceptedAt,
  acceptedAt,
  acceptTargetAt,
});

describe('bucketSellerHealth', () => {
  const day1 = { from: PAID, to: PAID.add({ hours: 24 }) };
  const day2 = { from: PAID.add({ hours: 24 }), to: PAID.add({ hours: 48 }) };

  it('counts paid, ready and late orders per window, in the order of the windows', () => {
    const rows = {
      paidAt: [PAID, PAID.add({ hours: 5 }), PAID.add({ hours: 30 }), PAID.add({ hours: 60 })],
      ready: [
        record({ readyAt: PAID.add({ minutes: 59 }) }),
        record({ readyAt: PAID.add({ hours: 25 }), acceptedAt: PAID.add({ hours: 24 }) }),
        record({ readyAt: PAID.add({ hours: 27 }), acceptedAt: PAID.add({ hours: 24 }) }),
      ],
      accept: [
        // On time: accepted at the target moment.
        answer(PAID.add({ minutes: 10 }), PAID.add({ minutes: 10 })),
        // Late: accepted a minute after the target.
        answer(PAID.add({ minutes: 11 }), PAID.add({ minutes: 10 })),
        // Never answered: cancelled at the deadline on day 2.
        {
          answeredAt: PAID.add({ hours: 30 }),
          acceptedAt: null,
          acceptTargetAt: PAID.add({ hours: 29 }),
        },
      ],
    };

    expect(bucketSellerHealth(rows, [day1, day2])).toEqual([
      { paid: 2, ready: 1, lateReady: 0, accepted: 2, lateAccept: 1 },
      { paid: 1, ready: 2, lateReady: 1, accepted: 1, lateAccept: 1 },
    ]);
  });

  it('puts an instant on the boundary into the later window only', () => {
    const rows = { paidAt: [day2.from], ready: [], accept: [answer(day2.from, day2.from)] };
    expect(bucketSellerHealth(rows, [day1, day2])).toEqual([
      { paid: 0, ready: 0, lateReady: 0, accepted: 0, lateAccept: 0 },
      { paid: 1, ready: 0, lateReady: 0, accepted: 1, lateAccept: 0 },
    ]);
  });
});

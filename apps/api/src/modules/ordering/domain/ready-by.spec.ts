import { Temporal } from '@mondapac/shared-kernel';
import { readyByOf } from './order';

const ACCEPTED = Temporal.Instant.from('2026-11-02T01:00:00Z');
const START = Temporal.Instant.from('2026-11-05T02:00:00Z');
const END = Temporal.Instant.from('2026-11-05T04:00:00Z');

describe('readyByOf', () => {
  it('is the acceptance time plus the frozen minutes', () => {
    const by = readyByOf({
      acceptedAt: ACCEPTED,
      deliveryMethod: 'instant',
      deliveryWindow: null,
      readyPrepMinutes: 90,
    });
    expect(by?.toString()).toBe('2026-11-02T02:30:00Z');
  });

  it('counts from a late acceptance, not from the payment (seller accept flow)', () => {
    // Paid at 01:00, accepted 25 minutes later: the promise moves with the acceptance.
    const by = readyByOf({
      acceptedAt: ACCEPTED.add({ minutes: 25 }),
      deliveryMethod: 'same_day',
      deliveryWindow: null,
      readyPrepMinutes: 60,
    });
    expect(by?.toString()).toBe('2026-11-02T02:25:00Z');
  });

  it('is the window start for a scheduled order', () => {
    const by = readyByOf({
      acceptedAt: ACCEPTED,
      deliveryMethod: 'scheduled',
      deliveryWindow: { start: START, end: END },
      readyPrepMinutes: 90,
    });
    expect(by?.toString()).toBe(START.toString());
  });

  it('is null until the seller accepts it and for an order placed without minutes', () => {
    const sellerOrder = {
      acceptedAt: ACCEPTED,
      deliveryMethod: 'same_day' as const,
      deliveryWindow: null,
      readyPrepMinutes: 60,
    };
    // Not paid, or paid and still waiting for its seller: no promise yet.
    expect(readyByOf({ ...sellerOrder, acceptedAt: null })).toBeNull();
    expect(
      readyByOf({
        ...sellerOrder,
        acceptedAt: null,
        deliveryMethod: 'scheduled',
        deliveryWindow: { start: START, end: END },
      }),
    ).toBeNull();
    expect(readyByOf({ ...sellerOrder, readyPrepMinutes: null })).toBeNull();
  });
});

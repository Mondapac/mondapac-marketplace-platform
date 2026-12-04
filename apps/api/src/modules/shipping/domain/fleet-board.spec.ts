import { Temporal } from '@mondapac/shared-kernel';
import { fleetBoardRows, medianMinutes, type FleetBoardBooking } from './fleet-board';

const T0 = Temporal.Instant.from('2026-12-04T00:00:00Z');
const at = (minutes: number) => T0.add({ minutes });
const SINCE = at(0);
const NOW = at(600);
const STALE = NOW.subtract({ minutes: 30 });
const feed = { lastWebhookAt: new Map([['uber_direct', at(590)]]), lastPollAt: new Map() };

const booking = (over: Partial<FleetBoardBooking>): FleetBoardBooking => ({
  fleet: 'uber_direct',
  progress: 'booked',
  createdAt: at(10),
  updatedAt: at(10),
  polledAt: null,
  deliveredAt: null,
  ...over,
});

const rows = (bookings: FleetBoardBooking[]) =>
  fleetBoardRows({
    fleets: [
      { fleet: 'uber_direct', enabled: true },
      { fleet: 'zoom2u', enabled: false },
    ],
    bookings,
    feed,
    since: SINCE,
    staleBefore: STALE,
  });

describe('medianMinutes', () => {
  it('is null for nothing, the middle for odd, the rounded mean of the middle two for even', () => {
    expect(medianMinutes([])).toBeNull();
    expect(medianMinutes([30, 10, 20])).toBe(20);
    expect(medianMinutes([10, 21])).toBe(16);
  });
});

describe('fleetBoardRows', () => {
  it('counts active, problems and no-update per fleet, and leaves other fleets at zero', () => {
    const [uber, zoom] = rows([
      booking({ progress: 'booked', updatedAt: at(580) }),
      booking({ progress: 'picked-up', updatedAt: at(100) }),
      booking({ progress: 'exception', updatedAt: at(200) }),
      booking({ progress: 'cancelled', updatedAt: at(300) }),
      booking({ progress: 'delivered', updatedAt: at(400), deliveredAt: at(400) }),
    ]);
    expect(uber).toMatchObject({
      active: 2,
      problems: 2,
      noUpdate: 1,
      shipments: 5,
      enabled: true,
    });
    expect(zoom).toMatchObject({
      active: 0,
      problems: 0,
      noUpdate: 0,
      shipments: 0,
      enabled: false,
    });
  });

  it('counts a recent poll as news, and a stale change with no poll as no news', () => {
    const [uber] = rows([
      booking({ progress: 'picked-up', updatedAt: at(100), polledAt: at(590) }),
      booking({ progress: 'picked-up', updatedAt: at(100), polledAt: at(200) }),
      booking({ progress: 'picked-up', updatedAt: at(100) }),
    ]);
    expect(uber!.noUpdate).toBe(2);
  });

  it('takes the median from booking to delivery of what finished in the period', () => {
    const [uber] = rows([
      booking({ progress: 'delivered', createdAt: at(10), deliveredAt: at(40) }),
      booking({ progress: 'delivered', createdAt: at(20), deliveredAt: at(90) }),
      booking({ progress: 'delivered', createdAt: at(30), deliveredAt: at(60) }),
      booking({ progress: 'delivered', createdAt: at(-500), deliveredAt: at(-100) }),
    ]);
    expect(uber!.medianBookedToDeliveredMinutes).toBe(30);
  });

  it('keeps active deliveries booked before the period, but counts shipments only in it', () => {
    const [uber] = rows([booking({ createdAt: at(-60), updatedAt: at(590) })]);
    expect(uber).toMatchObject({ active: 1, shipments: 0 });
  });

  it('reads the feed time by how the fleet reports', () => {
    const [uber, zoom] = rows([]);
    expect(uber).toMatchObject({ feed: 'webhook', lastFeedAt: at(590) });
    expect(zoom!.lastFeedAt).toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DeliverySection } from './delivery-section.tsx';
import {
  courierSteps,
  deliveryKindOf,
  hasProblem,
  isOpenedByHash,
  partAnchor,
  safeTrackingUrl,
} from './delivery-view.ts';
import { money, part, wrap } from './orders-test-kit.tsx';
import type { OrderDelivery, PartDelivery } from './types.ts';

// The delivery section of a seller card (design "Shipments and Orders", section 4): collapsed to
// one line unless the part has a problem or the page was opened at #part-N; no section for a
// pickup, a cancelled part or an unpaid order; never "no courier" when the detail is hidden.

const detail = (over: Partial<PartDelivery> = {}): PartDelivery => ({
  sellerOrderId: part().sellerOrderId,
  fleet: 'uber_direct',
  progress: 'picked-up',
  carrierStatus: 'PICKED_UP',
  carrierReference: 'del_8f3',
  trackingUrl: 'https://track.example/x',
  proofOfDelivery: false,
  bookedAt: '2026-12-04T01:00:00.000Z',
  updatedAt: '2026-12-04T01:30:00.000Z',
  lastPolledAt: null,
  fleetCost: null,
  feesPaid: null,
  ...over,
});
const answer = (...parts: PartDelivery[]): OrderDelivery => ({ available: true, parts });

const show = (over: {
  part?: ReturnType<typeof part>;
  delivery?: OrderDelivery | null;
  paid?: boolean;
  index?: number;
}) =>
  render(
    wrap(
      <DeliverySection
        part={over.part ?? part()}
        index={over.index ?? 2}
        paid={over.paid ?? true}
        delivery={over.delivery === undefined ? answer(detail()) : over.delivery}
      />,
    ),
  );
const section = () => document.querySelector('details');

beforeEach(() => {
  window.location.hash = '';
});
afterEach(cleanup);

describe('the pure rules', () => {
  it('has no courier for a pickup, a cancelled part or an unpaid order', () => {
    const base = part();
    expect(deliveryKindOf({ ...base, deliveryMethod: 'pickup' }, true, true, null)).toBe('none');
    expect(deliveryKindOf({ ...base, cancelledAt: '2026-12-04T00:00:00Z' }, true, true, null)).toBe(
      'none',
    );
    expect(deliveryKindOf(base, false, true, null)).toBe('none');
    expect(deliveryKindOf(base, true, true, null)).toBe('no-booking');
    expect(deliveryKindOf(base, true, false, null)).toBe('unavailable');
    expect(deliveryKindOf(base, true, true, detail())).toBe('booked');
  });

  it('calls a flagged part, a failed or cancelled delivery and a cost over the cap a problem', () => {
    const base = part();
    expect(hasProblem(base, detail())).toBe(false);
    expect(hasProblem({ ...base, deliveryAttention: 'no-carrier' }, null)).toBe(true);
    expect(hasProblem(base, detail({ progress: 'exception' }))).toBe(true);
    expect(hasProblem(base, detail({ progress: 'cancelled' }))).toBe(true);
    const cost = {
      chargedFleet: 'mondapac_drive',
      bookedFleet: 'uber_direct',
      chargedQuote: money('990'),
      bookedPrice: null,
      absorbed: null,
      capMinor: 300,
      overCap: true,
    };
    expect(hasProblem(base, detail({ fleetCost: cost }))).toBe(true);
  });

  it('builds the courier steps from the progress and treats an unknown word as booked', () => {
    expect(courierSteps(detail({ progress: 'booked' })).map((s) => s.state)).toEqual([
      'current',
      'pending',
      'pending',
    ]);
    expect(courierSteps(detail({ progress: 'delivered' })).map((s) => s.state)).toEqual([
      'done',
      'done',
      'done',
    ]);
    expect(courierSteps(detail({ progress: 'exception' })).map((s) => s.key)).toEqual([
      'booked',
      'exception',
    ]);
    expect(courierSteps(detail({ progress: 'weird' }))[0]?.state).toBe('current');
  });

  it('opens at the hash of its own part only, and renders only plain https links', () => {
    expect(partAnchor(2)).toBe('part-2');
    expect(isOpenedByHash('#part-2', 2)).toBe(true);
    expect(isOpenedByHash('#part-2', 1)).toBe(false);
    expect(isOpenedByHash('', 2)).toBe(false);
    expect(safeTrackingUrl('https://track.example/x')).toBe('https://track.example/x');
    for (const bad of ['http://x.example', 'javascript:alert(1)', 'https://a b', null]) {
      expect(safeTrackingUrl(bad)).toBeNull();
    }
  });
});

describe('DeliverySection', () => {
  it('shows nothing for a pickup, a cancelled part and an unpaid order', () => {
    show({ part: part({ deliveryMethod: 'pickup' }) });
    expect(section()).toBeNull();
    cleanup();
    show({ part: part({ cancelledAt: '2026-12-04T00:00:00Z' }) });
    expect(section()).toBeNull();
    cleanup();
    show({ paid: false });
    expect(section()).toBeNull();
  });

  it('is collapsed with one status line for a healthy delivery, with the anchor of its part', () => {
    show({});
    expect(section()?.open).toBe(false);
    expect(section()?.id).toBe('part-2');
    const summary = screen.getByText('Delivery').closest('summary')!;
    expect(summary.textContent).toContain('On the way');
    expect(summary.textContent).toContain('Uber Direct');
  });

  it('opens at once for a delivery problem and shows the courier card with its status, the raw one as a hint', () => {
    show({ delivery: answer(detail({ progress: 'exception', carrierStatus: 'DELIVERY_FAILED' })) });
    expect(section()?.open).toBe(true);
    expect(screen.getByTitle('DELIVERY_FAILED').textContent).toBe('Delivery failed');
    expect(screen.getByText('del_8f3')).toBeTruthy();
    expect(screen.getAllByText('Delivery failed').length).toBeGreaterThan(0);
    const link = screen.getByRole('link', { name: /open tracking/i });
    expect(link.getAttribute('href')).toBe('https://track.example/x');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('opens when the page address names its part', () => {
    window.location.hash = '#part-2';
    show({});
    expect(section()?.open).toBe(true);
  });

  it('shows the fleet cost card with what the platform absorbs, and the cap', () => {
    show({
      delivery: answer(
        detail({
          fleetCost: {
            chargedFleet: 'mondapac_drive',
            bookedFleet: 'uber_direct',
            chargedQuote: money('990'),
            bookedPrice: money('1240'),
            absorbed: money('250'),
            capMinor: 300,
            overCap: false,
          },
          feesPaid: money('150'),
        }),
      ),
    });
    window.location.hash = '#part-2';
    cleanup();
    show({
      delivery: answer(
        detail({
          fleetCost: {
            chargedFleet: 'mondapac_drive',
            bookedFleet: 'uber_direct',
            chargedQuote: money('990'),
            bookedPrice: money('1240'),
            absorbed: money('250'),
            capMinor: 300,
            overCap: false,
          },
          feesPaid: money('150'),
        }),
      ),
    });
    expect(screen.getByText('Platform absorbs')).toBeTruthy();
    expect(screen.getByText('$2.50')).toBeTruthy();
    expect(screen.getByText('$3.00')).toBeTruthy();
    expect(screen.getByText(/never charged more/i)).toBeTruthy();
    expect(screen.getByText(/\$1\.50/)).toBeTruthy();
    expect(screen.queryByText('Charged by the courier')).toBeNull();
  });

  it('shows what the courier charged by kind, the waiting time apart from the trip', () => {
    window.location.hash = '#part-2';
    const charges = {
      delivery: money('1240'),
      waiting: money('350'),
      cancellation: null,
      credit: money('-100'),
      replaced: null,
      total: money('1490'),
      quote: money('990'),
      overCap: true,
    };
    show({ delivery: answer(detail({ charges })) });
    const text = section()!.textContent;
    expect(text).toContain('Charged by the courier');
    expect(text).toContain('Courier charges over the cap');
    for (const line of ['$9.90', '$12.40', 'Waiting time$3.50', '$14.90']) {
      expect(text).toContain(line);
    }
    expect(text).toMatch(/Given back[-−]\$1\.00/);
    // A kind nobody charged has no line.
    expect(text).not.toContain('Cancellation');
    expect(text).not.toContain('Replaced couriers');
    expect(text).toContain('Courier quote at checkout: $9.90');
  });

  it('says the detail is not available, and never "no courier", when it is hidden or failed', () => {
    show({ delivery: { available: false, parts: [] } });
    expect(screen.getByText('Not available')).toBeTruthy();
    expect(screen.queryByText('No courier yet')).toBeNull();
    cleanup();
    show({ delivery: null });
    expect(screen.getByText('Not available')).toBeTruthy();
  });

  it('says no courier holds a paid delivering part without a booking, and opens when it is flagged', () => {
    show({ delivery: answer() });
    expect(screen.getByText('No courier yet')).toBeTruthy();
    expect(section()?.open).toBe(false);
    cleanup();
    show({ part: part({ deliveryAttention: 'no-carrier' }), delivery: answer() });
    expect(screen.getByText('Needs a courier')).toBeTruthy();
    expect(section()?.open).toBe(true);
  });
});

describe('a late delivery and how it was handed over', () => {
  const delay = {
    dueAt: '2026-12-04T02:00:00.000Z',
    estimatedArrivalAt: '2026-12-04T02:25:00.000Z',
    lateMinutes: 25,
    zone: 'Pacific/Chatham',
  };
  const valueOf = (label: string) => screen.queryByText(label)?.nextElementSibling?.textContent;

  it("marks an open late delivery and shows both times on the delivery's own clock", () => {
    show({ delivery: answer(detail({ delay })) });
    expect(screen.getByText('Late')).toBeTruthy();
    expect(valueOf('Was due')).toMatch(/3:45/);
    expect(valueOf('New expected time')).toMatch(/4:10.*\(25 minutes late\)/);
  });

  it('keeps the last news after the end, without the mark', () => {
    show({ delivery: answer(detail({ delay, progress: 'delivered' })) });
    expect(screen.queryByText('Late')).toBeNull();
    expect(valueOf('Last expected time')).toMatch(/4:10/);
    cleanup();
    // Delivered by hand, before the courier says so.
    const over = part({ fulfilment: 'delivered' });
    show({ part: over, delivery: answer(detail({ delay })) });
    expect(screen.queryByText('Late')).toBeNull();
  });

  it('says how it was handed over, the attempt and the temperature', () => {
    const proof = {
      method: 'photo',
      recordedAt: '2026-12-04T02:20:00.000Z',
      attempt: 2,
      temperatureCelsius: 3.5,
    };
    show({ delivery: answer(detail({ progress: 'delivered', proofOfDelivery: true, proof })) });
    expect(valueOf('Proof of delivery')).toMatch(/^Photo · /);
    expect(valueOf('Delivery attempt')).toBe('2');
    expect(valueOf('Temperature at the door')).toBe('3.5 °C');
    cleanup();
    show({
      delivery: answer(
        detail({
          progress: 'delivered',
          proof: { method: null, recordedAt: null, attempt: 1, temperatureCelsius: null },
        }),
      ),
    });
    expect(valueOf('Proof of delivery')).toBe('Handed over without a PIN or photo');
    expect(screen.queryByText('Temperature at the door')).toBeNull();
  });
});

import { money } from '@mondapac/shared-kernel';
import {
  chargedDeliveryOf,
  courierFeesOf,
  invoicedDeliveryOf,
  type FleetCharge,
  type InvoicedCharge,
  type ReportedFee,
} from './courier-invoice-cost';

const jpy = (amount: number) => money(BigInt(amount), 'JPY');
const charge = (amount: number, over: Partial<InvoicedCharge> = {}): InvoicedCharge => ({
  fleet: 'uber_direct',
  kind: 'delivery',
  amount: jpy(amount),
  superseded: false,
  state: 'counted',
  ...over,
});
const fee = (
  reason: ReportedFee['reason'],
  amount: number,
  fleet: ReportedFee['fleet'] = 'uber_direct',
): ReportedFee => ({ fleet, reason, amount: jpy(amount) });

describe('the courier fees of a delivery', () => {
  it('counts a fee once when the fleet reported it and then billed it', () => {
    const reported = [fee('waiting', 300), fee('cancel', 500)];
    expect(courierFeesOf(reported, [charge(350, { kind: 'waiting' })])).toEqual(jpy(850));
  });

  it('keeps the reported fee while the billed one is disputed, and that of another fleet', () => {
    expect(
      courierFeesOf([fee('waiting', 300)], [charge(900, { kind: 'waiting', state: 'disputed' })]),
    ).toEqual(jpy(300));
    expect(
      courierFeesOf([fee('waiting', 300, 'zoom2u')], [charge(350, { kind: 'waiting' })]),
    ).toEqual(jpy(650));
  });

  it('adds every billed fee, a replaced courier included, and is null without one', () => {
    expect(
      courierFeesOf(
        [],
        [
          charge(1000),
          charge(200, { kind: 'return' }),
          charge(100, { kind: 'cancel', superseded: true }),
          charge(50, { kind: 'other' }),
          charge(70, { kind: 'adjustment' }),
        ],
      ),
    ).toEqual(jpy(350));
    expect(courierFeesOf([], [charge(1000)])).toBeNull();
  });
});

describe('what confirmed invoices bill for a delivery', () => {
  it('is null without a charge', () => {
    expect(invoicedDeliveryOf([])).toBeNull();
  });

  it("tells the last courier's trip from a replaced one, an adjustment and a dispute", () => {
    expect(
      invoicedDeliveryOf([
        charge(1000),
        charge(800, { fleet: 'zoom2u', superseded: true }),
        charge(-50, { kind: 'adjustment' }),
        charge(200, { kind: 'waiting' }),
        charge(400, { kind: 'return', state: 'disputed' }),
        charge(900, { state: 'disputed' }),
      ]),
    ).toEqual({
      price: jpy(1000),
      cancelBilled: false,
      other: jpy(750),
      disputed: { charges: 2, amount: jpy(1300) },
    });
  });

  it('has no price while the trip is disputed or only a replaced courier billed one', () => {
    for (const only of [charge(1000, { state: 'disputed' }), charge(800, { superseded: true })]) {
      expect(invoicedDeliveryOf([only])?.price).toBeNull();
    }
  });

  it("notes a cancel only of the last courier's booking, and only when it counts", () => {
    const cancel = (over: Partial<InvoicedCharge>) =>
      invoicedDeliveryOf([charge(500, { kind: 'cancel', ...over })])?.cancelBilled;
    expect(cancel({})).toBe(true);
    expect(cancel({ superseded: true })).toBe(false);
    expect(cancel({ state: 'disputed' })).toBe(false);
  });

  it('takes money given back as an adjustment, whatever its kind', () => {
    const back = [
      charge(-1000),
      charge(-200, { kind: 'waiting' }),
      charge(-10, { kind: 'cancel' }),
    ];
    expect(invoicedDeliveryOf(back)).toMatchObject({
      price: null,
      cancelBilled: false,
      other: jpy(-1210),
    });
    expect(courierFeesOf([fee('waiting', 200)], back)).toEqual(jpy(200));
  });
});

describe("the fleet's own charges", () => {
  const told = (
    kind: FleetCharge['kind'],
    amount: number,
    over: Partial<FleetCharge> = {},
  ): FleetCharge => ({
    fleet: 'uber_direct',
    kind,
    amount: jpy(amount),
    superseded: false,
    ...over,
  });

  it('are the trip, the fees and the rest, each once', () => {
    const charges = [
      told('delivery-fee', 1000),
      told('waiting-fee', 200),
      told('cancellation-fee', 300, { superseded: true, fleet: 'zoom2u' }),
      told('delivery-fee', 400, { superseded: true, fleet: 'zoom2u' }),
      told('credit', -150),
    ];
    expect(chargedDeliveryOf(charges, [])).toEqual({
      price: jpy(1000),
      cancelCharged: false,
      other: jpy(250),
    });
    expect(courierFeesOf([], [], charges)).toEqual(jpy(500));
    expect(chargedDeliveryOf([], [])).toBeNull();
    expect(chargedDeliveryOf([told('cancellation-fee', 300)], [])).toEqual({
      price: null,
      cancelCharged: true,
      other: jpy(0),
    });
  });

  it('replace the fee the status feed reported, and a counted invoice charge replaces them', () => {
    const charges = [told('delivery-fee', 1000), told('waiting-fee', 200), told('credit', -150)];
    const reported = [fee('waiting', 300), fee('return', 50)];
    expect(courierFeesOf(reported, [], charges)).toEqual(jpy(250));
    const billed = [charge(1100), charge(220, { kind: 'waiting' })];
    expect(courierFeesOf(reported, billed, charges)).toEqual(jpy(270));
    // The invoice says nothing of the money given back, so the fleet's own word stays.
    // Its own trip price stays too: the billed one is compared with it.
    expect(chargedDeliveryOf(charges, billed)).toEqual({
      price: jpy(1000),
      cancelCharged: false,
      other: jpy(-150),
    });
    const other = (amount: number, credits = charges) =>
      chargedDeliveryOf(credits, [...billed, charge(amount, { kind: 'adjustment' })])?.other;
    expect(other(-150)).toEqual(jpy(0));
    // An adjustment in another amount is not that credit, and one line stands for one credit.
    expect(other(-50)).toEqual(jpy(-150));
    expect(other(-150, [...charges, told('credit', -150)])).toEqual(jpy(-150));
    // The trip of a replaced courier counts once.
    const replaced = { superseded: true, fleet: 'zoom2u' } as const;
    expect(
      chargedDeliveryOf([told('delivery-fee', 400, replaced)], [charge(450, replaced)]),
    ).toBeNull();
  });

  it('stay beside a disputed invoice charge and that of another fleet', () => {
    const charges = [told('delivery-fee', 1000), told('waiting-fee', 200)];
    const disputed = [
      charge(1500, { state: 'disputed' }),
      charge(900, { kind: 'waiting', state: 'disputed' }),
      charge(700, { fleet: 'zoom2u', superseded: true }),
    ];
    expect(chargedDeliveryOf(charges, disputed)?.price).toEqual(jpy(1000));
    expect(courierFeesOf([], disputed, charges)).toEqual(jpy(200));
  });
});

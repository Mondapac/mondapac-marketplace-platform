import { money } from '@mondapac/shared-kernel';
import {
  courierFeesOf,
  invoicedDeliveryOf,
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

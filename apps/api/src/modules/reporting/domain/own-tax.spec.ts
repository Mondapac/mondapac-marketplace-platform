import { ownTaxSupplyTotals, type OwnTaxSupplyGroup } from './own-tax';

const group = (over: Partial<OwnTaxSupplyGroup>): OwnTaxSupplyGroup => ({
  supply: 'commission',
  status: 'registered',
  taxRecorded: true,
  items: 1,
  net: 1000n,
  tax: 100n,
  ...over,
});
const NONE = { items: 0, net: 0n };

describe("Mondapac's own tax, added up", () => {
  it('adds up the tax on record, whatever the registration was', () => {
    const totals = ownTaxSupplyTotals([
      group({}),
      group({ status: 'unknown', items: 2, net: 500n, tax: 50n }),
      group({ supply: 'commission-refund', net: 300n, tax: 30n }),
    ]);
    expect(totals.commission).toEqual({
      items: 3,
      net: 1500n,
      tax: 150n,
      notRegistered: NONE,
      missing: NONE,
    });
    expect(totals['commission-refund']).toMatchObject({ items: 1, net: 300n, tax: 30n });
    expect(totals.delivery).toEqual({ ...NONE, tax: 0n, notRegistered: NONE, missing: NONE });
  });

  it('tells a commission without tax by right from one whose tax nobody recorded', () => {
    const untaxed = { taxRecorded: false, tax: 0n };
    expect(
      ownTaxSupplyTotals([
        group({ ...untaxed, status: 'not-registered', net: 100n }),
        group({ ...untaxed, status: 'registered', net: 20n }),
        group({ ...untaxed, status: 'unknown', net: 3n }),
      ]).commission,
    ).toEqual({
      items: 3,
      net: 123n,
      tax: 0n,
      notRegistered: { items: 1, net: 100n },
      missing: { items: 2, net: 23n },
    });
  });

  it('counts a delivery without a saved tax as missing one, also while not registered', () => {
    const totals = ownTaxSupplyTotals([
      group({ supply: 'delivery', status: 'not-registered', net: 1000n, tax: 100n }),
      group({ supply: 'delivery', status: 'not-registered', taxRecorded: false, tax: 0n }),
      group({ supply: 'delivery-refund', taxRecorded: true, net: 700n, tax: 0n }),
    ]);
    expect(totals.delivery).toMatchObject({
      tax: 100n,
      notRegistered: NONE,
      missing: { items: 1, net: 1000n },
    });
    // A tax of 0 on record is 0, not unknown.
    expect(totals['delivery-refund']).toMatchObject({ net: 700n, tax: 0n, missing: NONE });
  });
});

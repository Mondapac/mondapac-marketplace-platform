import { Temporal } from '@mondapac/shared-kernel';
import type { Id, TimeSpan } from '@mondapac/shared-kernel';
import { daysOnSaleAtMost, wasPriceEligible, type SaleRun } from './was-price';

describe.each([
  ['AU', { windowDays: 90, minDaysAtPrice: 28 }],
  ['ZZ', { windowDays: 60, minDaysAtPrice: 20 }],
] as const)('wasPriceEligible in market %s', (_code, rule) => {
  it('is eligible from the minimum number of days', () => {
    expect(wasPriceEligible(rule.minDaysAtPrice, rule)).toBe(true);
    expect(wasPriceEligible(rule.windowDays, rule)).toBe(true);
  });

  it('is not eligible below the minimum', () => {
    expect(wasPriceEligible(rule.minDaysAtPrice - 1, rule)).toBe(false);
    expect(wasPriceEligible(0, rule)).toBe(false);
  });

  it('fails closed on unknown or impossible history', () => {
    expect(wasPriceEligible(null, rule)).toBe(false);
    expect(wasPriceEligible(rule.windowDays + 1, rule)).toBe(false);
    expect(wasPriceEligible(-1, rule)).toBe(false);
    expect(wasPriceEligible(rule.minDaysAtPrice + 0.5, rule)).toBe(false);
  });
});

describe('daysOnSaleAtMost', () => {
  const to = Temporal.Instant.from('2026-12-01T00:00:00Z');
  const ago = (days: number) => to.subtract({ hours: days * 24 });
  const from = ago(90);
  const SELLER = 'seller-1' as Id<'Seller'>;
  const [PRODUCT, OTHER] = ['product-1' as Id<'Product'>, 'product-2' as Id<'Product'>];
  const run = (over: Partial<SaleRun> = {}): SaleRun => ({
    status: 'ACTIVE',
    testMode: false,
    startsAt: ago(10),
    endsAt: null,
    createdAt: ago(10),
    updatedAt: ago(10),
    productIds: [PRODUCT],
    sellerIds: [],
    ...over,
  });
  const days = (
    sales: SaleRun[],
    productId: Id<'Product'> | null = PRODUCT,
    during: readonly TimeSpan[] = [{ from, to: null }],
  ) => daysOnSaleAtMost(sales, { sellerId: SELLER, productId }, during, to);

  it('counts the days a sale ran inside the window, a part day as a whole one', () => {
    expect(days([])).toBe(0);
    expect(days([run()])).toBe(10);
    expect(days([run({ endsAt: ago(6) })])).toBe(4);
    expect(days([run({ endsAt: ago(6).add({ minutes: 1 }) })])).toBe(5);
    expect(days([run({ startsAt: ago(200), createdAt: ago(200), updatedAt: ago(200) })])).toBe(90);
    expect(days([run({ startsAt: to.add({ hours: 24 }) })])).toBe(0);
  });

  it('counts only the time inside the spans', () => {
    const during = [
      { from: ago(30), to: ago(18) },
      { from: ago(9), to: ago(7) },
      { from: ago(2), to: null },
    ];
    const long = { createdAt: ago(20), updatedAt: ago(20), startsAt: ago(20) };
    expect(days([run(long)], PRODUCT, during)).toBe(6);
    expect(days([run(long), run()], PRODUCT, during)).toBe(6);
    expect(days([run({ ...long, endsAt: ago(9) })], PRODUCT, during)).toBe(2);
    expect(days([run(long)], PRODUCT, [])).toBe(0);
  });

  it('counts a day with several sales once', () => {
    expect(
      days([
        run(),
        run({ endsAt: ago(5) }),
        run({ createdAt: ago(20), updatedAt: ago(20), startsAt: ago(20), endsAt: ago(8) }),
      ]),
    ).toBe(20);
  });

  it('leaves out a sale of other products or sellers, a test and one that never ran', () => {
    expect(days([run({ productIds: [OTHER] })])).toBe(0);
    expect(days([run({ sellerIds: ['seller-2' as Id<'Seller'>] })])).toBe(0);
    expect(days([run({ testMode: true })])).toBe(0);
    expect(days([run({ status: 'PENDING_APPROVAL' })])).toBe(0);
  });

  it('counts every product and an unknown one for a sale that names none', () => {
    expect(days([run({ productIds: [] })])).toBe(10);
    expect(days([run({ productIds: [OTHER] })], null)).toBe(10);
  });

  it('counts a changed sale from its creation to the change, whatever it says now', () => {
    const changed = { createdAt: ago(40), startsAt: ago(40), updatedAt: ago(15) };
    expect(days([run({ ...changed, status: 'PAUSED' })])).toBe(25);
    expect(days([run({ ...changed, productIds: [OTHER] })])).toBe(25);
    expect(days([run(changed)])).toBe(40);
  });
});

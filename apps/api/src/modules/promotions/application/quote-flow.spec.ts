import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  PROMOTION_TAX_TOPICS,
  type PromotionRecord,
  type PromotionTaxTopic,
} from '../domain/promotion';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import { promotionsForCart } from './quote-flow';
import { FakeTaxTopics, taxAnsweredIn } from '../../../../test/support/fake-tax-topics';

// How stored promotions become the plain input of the pure calculation, on both Market fixtures
// (AU: tax ruling open, so platform money applies to test orders only; ZZ: ruling confirmed).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x5e1);
const OTHER = id<'Seller'>(0x5e2);

describe.each([['AU'], ['ZZ']] as const)('promotions for a cart in market %s', (code) => {
  const own = {
    ...policy.settings(testMarketContext(code, 'default'))!,
    limitsApplied: true,
  } as const;
  const confirmed = taxAnsweredIn(code);
  // As `activeSettings` gives them.
  const openTopics = new Set(confirmed ? PROMOTION_TAX_TOPICS : []);
  const settings = { ...own, rules: { ...own.rules, openTopics } };

  const record = (n: number, extra: Partial<PromotionRecord> = {}): PromotionRecord => ({
    id: id<'Promotion'>(0x900 + n),
    status: 'ACTIVE',
    ownerSellerId: null,
    currency: settings.currency,
    priorApproved: false,
    pausedBy: null,
    createdByAccountId: id<'Account'>(0xad),
    createdAt: T0,
    updatedAt: T0,
    type: 'CART_DISCOUNT',
    name: 'p',
    funding: 'PLATFORM',
    platformSplitBps: null,
    combinable: true,
    code: null,
    startsAt: T0,
    endsAt: null,
    testMode: false,
    specialCampaign: false,
    reward: { kind: 'PERCENT', bps: 500 },
    capMinor: null,
    maxPerOrderMinor: null,
    maxTotalUses: null,
    maxUsesPerCustomer: null,
    budgetMinor: 100000n,
    minSpendMinor: null,
    productIds: [],
    categoryIds: [],
    brandIds: [],
    collectionIds: [],
    sellerIds: [],
    zones: [],
    tiers: [],
    buyQty: null,
    getQty: null,
    giftProductId: null,
    groupQty: null,
    bundleItems: [],
    maxRepeatsPerOrder: null,
    flashUnitLimit: null,
    flashTimeZone: null,
    packDate: null,
    segmentKind: null,
    segmentMinDays: null,
    segmentGroupId: null,
    refereeRewardMinor: null,
    hours: null,
    ...extra,
  });
  const cart = (
    records: PromotionRecord[],
    extra: Partial<Parameters<typeof promotionsForCart>[0]> = {},
  ) =>
    promotionsForCart({
      records,
      usage: new Map(),
      optIns: new Map(),
      settings,
      firstOrder: null,
      thresholds: new Map(),
      zones: [],
      testMode: false,
      ...extra,
    });

  it('keeps platform money out of a real order until the tax ruling is confirmed', () => {
    const real = cart([record(1)]);
    expect(real).toHaveLength(confirmed ? 1 : 0);
    expect(cart([record(1, { testMode: true })], { testMode: true })).toHaveLength(1);
    // Seller money is never held back by the ruling.
    expect(cart([record(2, { funding: 'SELLER', ownerSellerId: SELLER })])).toHaveLength(1);
  });

  it('gives of the platform only what the answered topics cover', () => {
    const generated = { type: 'BATCH_CODE', minSpendMinor: null } as const;
    const batch = { promotionId: id<'Promotion'>(0x903), code: 'pack', used: false };
    const given = (...topics: PromotionTaxTopic[]) =>
      cart([record(1), record(3, generated)], {
        batch,
        settings: {
          ...own,
          rules: { ...own.rules, openTopics: new Set(topics) },
        },
      }).length;
    expect(given()).toBe(0);
    expect(given('gifts-and-credit')).toBe(0);
    expect(given('platform-discounts')).toBe(1);
    expect(given('platform-discounts', 'gifts-and-credit')).toBe(2);
    // Settings that never asked for the answers give nothing.
    expect(cart([record(1)], { settings: own })).toHaveLength(0);
  });

  it('gives a delivery that the platform pays only with the answer on it', () => {
    const records = [
      record(1),
      record(2, { type: 'FREE_SHIPPING', reward: { kind: 'PERCENT', bps: 10000 } }),
      record(3, { type: 'BATCH_CODE', oneDelivery: true, reward: { kind: 'PERCENT', bps: 10000 } }),
    ];
    const given = (...topics: PromotionTaxTopic[]) =>
      cart(records, {
        batch: { promotionId: id<'Promotion'>(0x903), code: 'pack', used: false },
        freeShipping: {
          mode: 'WHOLE_CART',
          defaultMinor: 5000n,
          sellerDefaultMinor: 5000n,
          sellers: new Map(),
        },
        zones: ['Z1'],
        settings: { ...own, rules: { ...own.rules, openTopics: new Set(topics) } },
      }).map((promotion) => promotion.id);
    const [discount, delivery, coupon] = records.map((one) => one.id);
    expect(given('platform-discounts', 'gifts-and-credit')).toEqual([discount]);
    expect(given('platform-free-delivery')).toEqual([delivery, 'free-shipping:Z1']);
    expect(given(...PROMOTION_TAX_TOPICS)).toEqual([
      discount,
      delivery,
      coupon,
      'free-shipping:Z1',
    ]);
  });

  it('leaves out a row without the terms its type needs, so one bad row never fails a quote', () => {
    const seller = { funding: 'SELLER', ownerSellerId: SELLER } as const;
    expect(
      cart(
        [record(1, { type: 'TIERED_CART', tiers: [] }), record(2, { type: 'BUNDLE', ...seller })],
        { testMode: true },
      ),
    ).toEqual([]);
    expect(cart([record(3, { type: 'BUY_X_GET_Y', ...seller })], { testMode: true })).toEqual([]);
    expect(cart([record(4, { type: 'MULTI_BUY', ...seller })], { testMode: true })).toEqual([]);
  });

  it('leaves out a row the calculation would refuse, so one bad row never fails a quote', () => {
    const seller = { funding: 'SELLER', ownerSellerId: SELLER } as const;
    const bad = record(7, { type: 'BUY_X_GET_Y', ...seller, buyQty: 0, getQty: 1 });
    const good = record(8, { funding: 'SELLER', ownerSellerId: SELLER });
    expect(cart([bad, good], { testMode: true }).map((p) => p.id)).toEqual([good.id]);
  });

  it('leaves out a public code whose text is the entered single-use code', () => {
    const publicCode = record(9, { type: 'CART_CODE', code: 'SAMECODE1234' });
    const batch = record(10, { type: 'BATCH_CODE', code: null });
    const picked = cart([publicCode, batch], {
      testMode: true,
      batch: { promotionId: batch.id, code: 'SAMECODE1234', used: false },
    });
    expect(picked.map((p) => p.id)).toEqual([batch.id]);
  });

  it('leaves a test-mode promotion out of a real order', () => {
    expect(cart([record(1, { funding: 'SELLER', ownerSellerId: SELLER, testMode: true })])).toEqual(
      [],
    );
  });

  it('holds the seller share of a co-funded campaign to the seller maximum, and no other promotion', () => {
    const campaign = record(3, {
      type: 'CO_FUNDED_CAMPAIGN',
      funding: 'CO_FUNDED',
      platformSplitBps: 4000,
      testMode: true,
    });
    const [co] = cart([campaign], { testMode: true, optIns: new Map([[campaign.id, [SELLER]]]) });
    expect(co?.sellerMaxShareBps).toBe(settings.rules.sellerMaxDiscountBps);
    const [plain] = cart([record(4, { testMode: true })], { testMode: true });
    expect(plain?.sellerMaxShareBps ?? null).toBeNull();
    const [own] = cart([record(5, { funding: 'SELLER', ownerSellerId: SELLER })]);
    expect(own?.sellerMaxShareBps ?? null).toBeNull();
  });

  it('holds a seller promotion to the lower of the maximum and the approval threshold until an admin approved it', () => {
    const own = { funding: 'SELLER' as const, ownerSellerId: SELLER };
    const [pending] = cart([record(1, own)]);
    expect(pending?.maxShareBps).toBe(
      Math.min(settings.rules.sellerMaxDiscountBps, settings.rules.priorApprovalDiscountBps),
    );
    const [approved] = cart([record(2, { ...own, priorApproved: true })]);
    expect(approved?.maxShareBps).toBe(settings.rules.sellerMaxDiscountBps);
  });

  it('leaves a promotion out once its total uses or its budget are gone', () => {
    const limited = record(1, { funding: 'SELLER', ownerSellerId: SELLER, maxTotalUses: 2 });
    const usage = new Map([
      [limited.id, { usesCount: 2, spentMinor: 0n, sellerShareMinor: 0n, platformShareMinor: 0n }],
    ]);
    expect(cart([limited], { usage })).toEqual([]);

    const budget = record(2, { budgetMinor: 1000n, testMode: true });
    const spent = new Map([
      [
        budget.id,
        { usesCount: 1, spentMinor: 1200n, sellerShareMinor: 0n, platformShareMinor: 0n },
      ],
    ]);
    const [left] = cart([budget], { usage: spent, testMode: true });
    expect(left?.budgetRemaining).toBe(0n);
  });

  it('puts a co-funded campaign on the sellers that opted in and that it is aimed at', () => {
    const campaign = record(1, {
      type: 'CO_FUNDED_CAMPAIGN',
      funding: 'CO_FUNDED',
      platformSplitBps: 4000,
      testMode: true,
      sellerIds: [SELLER],
    });
    expect(cart([campaign], { testMode: true })).toEqual([]);
    const optIns = new Map([[campaign.id, [SELLER, OTHER]]]);
    const [applied] = cart([campaign], { optIns, testMode: true });
    expect(applied?.sellerIds).toEqual([SELLER]);
    expect(applied?.platformShareBps).toBe(4000);
  });

  it('adds the first-order discount and a free-shipping rule per zone, each with its own threshold', () => {
    const firstOrder = {
      enabled: true,
      kind: 'FIXED' as const,
      percentBps: null,
      amountMinor: 800n,
      capMinor: null,
      minSpendMinor: 3000n,
      monthlyBudgetMinor: 100000n,
    };
    const result = cart([], {
      firstOrder,
      zones: ['city', 'remote'],
      thresholds: new Map([['remote', 12000n]]),
      freeShipping: {
        mode: 'WHOLE_CART',
        defaultMinor: 9100n,
        sellerDefaultMinor: 5000n,
        sellers: new Map(),
      },
      testMode: true,
    });
    expect(result.map((p) => p.id)).toEqual([
      'first-order',
      'free-shipping:city',
      'free-shipping:remote',
    ]);
    expect(result[0]?.firstOrderOnly).toBe(true);
    expect(result[1]?.minSpend).toBe(9100n);
    expect(result[2]?.minSpend).toBe(12000n);

    // Free delivery that is switched off gives no rule for any zone.
    expect(cart([], { zones: ['city'], freeShipping: null, testMode: true })).toEqual([]);
    expect(cart([], { zones: ['city'], testMode: true })).toEqual([]);

    // Off, and held back in a real order while the ruling is open.
    expect(cart([], { firstOrder: { ...firstOrder, enabled: false } })).toEqual([]);
    const freeShipping = {
      mode: 'WHOLE_CART' as const,
      defaultMinor: 9100n,
      sellerDefaultMinor: 5000n,
      sellers: new Map(),
    };
    expect(cart([], { firstOrder, zones: ['city'], freeShipping })).toHaveLength(confirmed ? 2 : 0);
  });
});

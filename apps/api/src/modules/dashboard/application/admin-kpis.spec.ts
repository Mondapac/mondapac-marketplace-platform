import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import type { PermissionKey } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type {
  OwnTaxAnswer,
  DeliveryCostsAnswer,
  DiscountCostAnswer,
  FinanceAnswer,
  OperationsAnswer,
  OrderStatusAnswer,
  GuestSignUpsAnswer,
  MarketplaceReviewsAnswer,
  MarketplaceCommissionAnswer,
  MonthlyTargetAnswer,
  NetRevenueBreakdownAnswer,
  CampaignLinkSalesAnswer,
  CouponsAnswer,
  FriendReferralsAnswer,
  NewBuyersAnswer,
  OrdersByStateAnswer,
  RunningDiscountsAnswer,
  SellerSignUpsAnswer,
  PointsProgramAnswer,
  ShopReferralsAnswer,
  ShoppingFunnelAnswer,
  ZeroResultSearchesAnswer,
  AbandonedCartsAnswer,
  ReportingKpiFacade,
  TopCategoriesAnswer,
  TopSellersAnswer,
} from '../../reporting';
import { ADMIN_KPI_SECTION_KEYS, type AdminKpiSectionName } from './admin-kpi-sections';
import type { DashboardViewer } from './ports/viewer-permissions';
import {
  ViewAdminKpis,
  type AdminKpisAnswer,
  type AdminKpisDependencies,
} from './use-cases/view-admin-kpis.use-case';
import { adminKpisBody } from '../presentation/dashboard.dto';

// The admin KPI composer (dashboards upgrade phase 5): each section is asked only when the viewer
// holds its key, a slow or failing section answers `error` and the other still answers, and the
// body turns money into strings.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const gate = createUseCaseGate(markets, {
  check: () => Promise.resolve({ allowed: true as const }),
});
const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const ORDERS = 'ordering.order.view' as PermissionKey;
const MONEY = 'commission-payouts.settlement.view' as PermissionKey;
const REVIEWS = 'reviews.settings.view' as PermissionKey;
const PROMO_MANAGE = 'promotions.promotion.manage' as PermissionKey;
const CAMPAIGN_VIEW = 'marketing.campaign.view' as PermissionKey;
const FRIENDS_VIEW = 'promotions.referral.view' as PermissionKey;
const SHOPS_VIEW = 'marketing.seller-referral.view' as PermissionKey;
const POINTS_VIEW = 'loyalty.program.view' as PermissionKey;
const DELIVERY = 'reporting.delivery-report.view' as PermissionKey;
const TARGET = 'settings.monthly-revenue-target.view' as PermissionKey;

const operations = { period: { id: '7d' }, sellersWithOrders: 3 } as unknown as OperationsAnswer;
const finance = {
  period: {
    id: '7d',
    current: { from: '2026-11-16', to: '2026-11-22' },
    previous: { from: '2026-11-09', to: '2026-11-15' },
    days: 7,
  },
  currency: 'AUD',
  generatedAt: NOW,
  refreshedAt: NOW.subtract({ minutes: 2 }),
  current: {
    gmvWithTax: 123_456n,
    gmvWithoutTax: 112_233n,
    refundedWithTax: 0n,
    refundRateBp: 0,
    netSalesWithTax: 123_456n,
    averageOrderWithTax: null,
  },
  previous: {
    gmvWithTax: 0n,
    gmvWithoutTax: 0n,
    refundedWithTax: 0n,
    refundRateBp: null,
    netSalesWithTax: 0n,
    averageOrderWithTax: null,
  },
  deltas: {},
  series: [{ day: '2026-11-22', gmvWithTax: 5n, gmvWithoutTax: 4n, refundedWithTax: 1n }],
  previousSeries: [],
} as unknown as FinanceAnswer;

const topSellers = {
  period: finance.period,
  currency: 'AUD',
  generatedAt: NOW,
  rows: [
    {
      sellerId: id(0x51),
      gmvWithTax: 1_842_000n,
      ordersPaid: 311,
      onTimeRateBp: 9700,
      refundRateBp: 60,
    },
    {
      sellerId: id(0x52),
      gmvWithTax: 900_000n,
      ordersPaid: 20,
      onTimeRateBp: null,
      refundRateBp: null,
    },
  ],
} as unknown as TopSellersAnswer;

const NIL = '00000000-0000-0000-0000-000000000000';
const topCategories = {
  period: finance.period,
  currency: 'AUD',
  generatedAt: NOW,
  rows: [
    { categoryId: id(0x61), salesWithTax: 500_000n, previousSalesWithTax: 410_000n, orders: 40 },
    { categoryId: NIL, salesWithTax: 20_000n, previousSalesWithTax: 0n, orders: 2 },
  ],
  other: { salesWithTax: 3_000n, previousSalesWithTax: 9_000n },
} as unknown as TopCategoriesAnswer;

const ordersByState = {
  period: finance.period,
  generatedAt: NOW,
  byState: {
    status: 'available',
    paid: 400,
    states: [{ state: 'QLD', orders: 300, shareBp: 7500 }],
    other: null,
    unknown: { orders: 100, shareBp: 2500 },
  },
} as unknown as OrdersByStateAnswer;

const monthlyTarget: MonthlyTargetAnswer = {
  generatedAt: NOW,
  timezone: 'Australia/Brisbane',
  currency: 'AUD',
  refreshedAt: null,
  figures: {
    month: '2026-11',
    lastMonth: '2026-10',
    daysInMonth: 30,
    dayOfMonth: 22,
    daysLeft: 9,
    monthToDate: 190_560_00n,
    lastMonthTotal: 221_040_00n,
    forecast: { status: 'estimate', amount: 248_600_00n },
    target: 240_000_00n,
    progressBp: 7940,
    paceBp: 10358,
    toGo: 49_440_00n,
    perDayToGo: 5_493_33n,
  },
} as unknown as MonthlyTargetAnswer;

const NA = { value: 0, direction: 'flat', state: 'na' } as const;
const shoppingFunnel = {
  period: finance.period,
  generatedAt: NOW,
  funnel: {
    status: 'available',
    viewed: { count: 120, rateBp: null, change: NA, rateChange: NA },
    carted: { count: 30, rateBp: 2500, change: NA, rateChange: NA },
    checkedOut: { count: 12, rateBp: 4000, change: NA, rateChange: NA },
    paid: { count: null, rateBp: null, change: NA, rateChange: NA },
    recordedDays: 6,
    periodDays: 7,
  },
} as unknown as ShoppingFunnelAnswer;

const guestSignUps = {
  from: Temporal.PlainDate.from('2026-07-27'),
  to: Temporal.PlainDate.from('2026-10-18'),
  generatedAt: NOW,
  result: {
    status: 'available',
    withForm: { guests: 12_000, accounts: 312, accountRateBp: 260, ordered: 40, orderRateBp: 33 },
    withoutForm: {
      guests: 11_900,
      accounts: 238,
      accountRateBp: 200,
      ordered: null,
      orderRateBp: null,
    },
    enoughGuests: true,
    minimumGuests: 10_000,
  },
} satisfies GuestSignUpsAnswer;
const reviews30 = {
  period: {
    id: '30d',
    current: { from: '2026-10-24', to: '2026-11-22' },
    previous: { from: '2026-09-24', to: '2026-10-23' },
    days: 30,
  },
  generatedAt: NOW,
  reviews: {
    status: 'available',
    reviews: 10,
    reviewsChange: { value: 2500, direction: 'up', state: 'ok' },
    averageTimes100: 360,
    averageChangeTimes100: NA,
    histogram: [1, 1, 2, 3, 3],
    lowStarShareBp: 2000,
    lowStarShareChange: NA,
  },
} as unknown as MarketplaceReviewsAnswer;
const zeroResultSearches = {
  period: finance.period,
  generatedAt: NOW,
  searches: {
    status: 'available',
    queries: [
      { query: 'sangak bread', searches: 41, searcherDays: 22, days: 2 },
      { query: 'barberry', searches: 12, searcherDays: 10, days: 1 },
    ],
    recordedDays: 6,
    periodDays: 7,
  },
} as unknown as ZeroResultSearchesAnswer;

const discountCost: DiscountCostAnswer = {
  period: finance.period,
  generatedAt: NOW,
  currency: 'AUD',
  cost: {
    status: 'available',
    orders: 42,
    amount: 50_000n,
    platformShare: 30_000n,
    sellerShare: 20_000n,
    platformShareBp: 6000,
    gmvShareBp: 900,
    change: { value: 2500, direction: 'up', state: 'ok' },
    previousAmount: 40_000n,
    byKind: [
      { kind: 'promotion', uses: 40, amount: 40_000n, platformShare: 20_000n, shareBp: 8000 },
      { kind: 'first-order', uses: 5, amount: 10_000n, platformShare: 10_000n, shareBp: 2000 },
      { kind: 'free-shipping', uses: null, amount: null, platformShare: null, shareBp: null },
    ],
    released: null,
    returned: { orders: 5, amount: 900n },
    refundsCounted: true,
  },
};

const newBuyers: NewBuyersAnswer = {
  period: finance.period,
  generatedAt: NOW,
  currency: 'AUD',
  buyers: {
    newBuyers: 20,
    previousNewBuyers: 10,
    change: { value: 10_000, direction: 'up', state: 'ok' },
    orders: { first: 24, repeat: 30, unknown: 2 },
    boughtAgain: {
      withinDays: 30,
      group: { from: '2026-10-16', to: '2026-10-22' } as never,
      status: 'available',
      buyers: 10,
      boughtAgain: 3,
      rateBp: 3000,
    },
    firstOrderDiscount: { status: 'available', costPerNewBuyer: 450n, orders: 12, shareBp: 6000 },
    friendInvites: { status: 'available', buyers: 6, shareBp: 3000 },
  },
};

const coupons: CouponsAnswer = {
  period: finance.period,
  generatedAt: NOW,
  currency: 'AUD',
  endsSoonDays: 7,
  coupons: {
    status: 'available',
    uses: 92,
    publicUses: 28,
    previousUses: 76,
    change: { value: 2105, direction: 'up', state: 'ok' },
    amount: 115_000n,
    endedUnused: 38,
    apology: { uses: 3, amount: null },
    now: { ready: 410, endingSoon: 52 },
    refundsCounted: true,
  },
};

const LINK = {
  id: '0198aaaa-0000-7000-8000-0000000000c1' as Id<'CampaignLink'>,
  label: 'Instagram bio',
  campaignId: '0198aaaa-0000-7000-8000-0000000000c2' as Id<'Campaign'>,
  campaignName: 'Ramadan 2027',
};
const friendReferrals: FriendReferralsAnswer = {
  period: finance.period,
  generatedAt: NOW,
  currency: 'AUD',
  friends: {
    status: 'available',
    invites: 124,
    firstOrders: 37,
    firstOrdersBp: 2984,
    rewards: { count: 37, amount: 74_000n },
    held: 2,
    refundsCounted: true,
  },
};
const shopReferrals: ShopReferralsAnswer = {
  period: finance.period,
  generatedAt: NOW,
  currency: 'AUD',
  shops: {
    status: 'available',
    goal: { amount: 100_000n, currency: 'AUD', days: 90 },
    joined: 7,
    reached: 3,
    held: 1,
    rewards: { count: 3, amount: null },
  },
};
const pointsProgram: PointsProgramAnswer = {
  period: finance.period,
  generatedAt: NOW,
  currency: 'AUD',
  points: {
    status: 'available',
    name: 'Mondapoint',
    open: true,
    given: 96_200n,
    used: 42_000n,
    usedBp: 4366,
    owed: { points: 318_400n, amount: 318_400n, passed: false },
    pending: 18_900n,
    ending: { days: 30, members: 3, points: null },
    members: 2_338,
    levels: [{ programId: 'c1', programName: 'Club', name: 'Gold', members: 88 }],
    withoutLevel: 2_250,
  },
};
const campaignLinkSales: CampaignLinkSalesAnswer = {
  period: finance.period,
  generatedAt: NOW,
  currency: 'AUD',
  linkSales: {
    status: 'available',
    countsLinks: true,
    orders: 40,
    sales: 226_000n,
    gmvShareBp: 1140,
    rows: [
      { source: { kind: 'link', id: LINK.id }, orders: 25, sales: 150_000n },
      { source: { kind: 'partner-codes' }, orders: null, sales: null },
    ],
    links: [LINK],
  },
};

const runningDiscounts: RunningDiscountsAnswer = {
  period: finance.period,
  generatedAt: NOW,
  currency: 'AUD',
  running: 7,
  rows: [
    {
      discount: {
        key: '01990000-0000-7000-8000-0000000000d1',
        source: 'promotion',
        type: 'CART_DISCOUNT',
        name: 'Spring',
        seller: { id: '01990000-0000-7000-8000-00000005e111' as never, storeName: 'Noor' },
        payer: 'SELLER',
        endsAt: Temporal.Instant.from('2026-12-01T00:00:00Z'),
        budget: { period: 'total', amount: 10_000n, spent: 8_500n, percent: 85, level: 'warning' },
      },
      figures: {
        status: 'available',
        orders: 9,
        sales: 90_000n,
        salesIncomplete: false,
        cost: 9_000n,
      },
    },
    {
      discount: {
        key: 'free-shipping',
        source: 'market-setting',
        type: 'FREE_SHIPPING',
        name: null,
        seller: null,
        payer: 'PLATFORM',
        endsAt: null,
        budget: null,
      },
      figures: { status: 'not-enough-data', minimum: 5 },
    },
  ],
};

const abandonedCarts = {
  period: finance.period,
  generatedAt: NOW,
  abandonedCarts: {
    status: 'available',
    carts: 42,
    approximateValue: { amount: 412_600n, currency: 'AUD' },
    asOfDay: '2026-11-23',
    change: NA,
    recordedDays: 6,
    periodDays: 7,
  },
} as unknown as AbandonedCartsAnswer;

const NO_CHANGE = { value: 0, direction: 'flat', state: 'na' } as const;
const NET_DELTA = { value: 120, direction: 'up', state: 'ok' } as const;
const netRevenue = {
  period: finance.period,
  currency: 'AUD',
  generatedAt: NOW,
  refreshedAt: NOW,
  readiness: { ready: true, reason: 'ready' },
  current: {
    figure: {
      status: 'complete',
      total: 142_000n,
      parts: {
        commission: 190_000n,
        deliveryResult: -4_000n,
        platformDiscounts: 11_000n,
        cashbackAndCredits: 9_000n,
        platformRefunds: 1_000n,
        fees: 21_500n,
        lostDisputes: 1_500n,
      },
      creditsWithoutOrder: 6_000n,
      gmv: 1_494_736n,
      takeRateBp: 950,
    },
    coverage: {
      orders: 1512,
      counted: 1496,
      leftOut: { waiting: 11, disputed: 2, unknown: 3, notRecorded: 0 },
    },
  },
  previous: {
    figure: { status: 'withheld', reason: 'too-few-orders', missing: [] },
    coverage: {
      orders: 40,
      counted: 3,
      leftOut: { waiting: 37, disputed: 0, unknown: 0, notRecorded: 0 },
    },
  },
  deltas: { total: { ...NET_DELTA, state: 'na' }, takeRateBp: NET_DELTA },
  estimatedDeliveries: 212,
  accountFees: { amount: -2_500n, readUntil: null },
} as unknown as NetRevenueBreakdownAnswer;
const sellerSignUps = {
  period: finance.period,
  generatedAt: Temporal.Instant.from('2026-11-15T02:00:00Z'),
  funnel: {
    stages: [
      { stage: 'started', count: 8, ofStartedBp: 10_000, ofPreviousBp: null, medianSeconds: null },
      { stage: 'emailProven', count: 6, ofStartedBp: 7500, ofPreviousBp: 7500, medianSeconds: 90 },
    ],
    startToSubmittedSeconds: null,
  },
} satisfies SellerSignUpsAnswer;

const commission = {
  period: finance.period,
  currency: 'AUD',
  current: { figure: { status: 'complete', amount: 191_000n }, orders: 1512, known: 1500 },
  previous: { figure: { status: 'withheld', reason: 'too-few-orders' }, orders: 40, known: 3 },
  change: { ...NET_DELTA, state: 'na' },
} as unknown as MarketplaceCommissionAnswer;
const deliveryCosts = {
  period: finance.period,
  generatedAt: NOW,
  currency: 'AUD',
  summary: {
    tally: {
      figures: {
        deliveries: 412,
        price: 518200n,
        freeDelivery: 144150n,
        refunded: 9700n,
        buyersPaid: 364350n,
        quoted: 456400n,
        courierPrice: 473400n,
        fees: 5800n,
        courierCost: 479200n,
        creditedByMistake: 0n,
        result: -114850n,
      },
      notInResult: { waiting: 14, unknown: 3, notRecorded: 0, notCounted: 9 },
    },
    resultWithoutFreeDelivery: 29300n,
    averageCost: 1163n,
    freeDeliveries: 137,
    previous: { deliveries: 390, result: -87400n },
    changes: {
      deliveries: NO_CHANGE,
      buyersPaid: NO_CHANGE,
      courierCost: NO_CHANGE,
      freeDelivery: NO_CHANGE,
    },
    history: { finished: false, completeFrom: '2026-11-20' },
  },
} as unknown as DeliveryCostsAnswer;

const orderStatus: OrderStatusAnswer = {
  period: finance.period,
  timezone: 'Australia/Brisbane',
  window: {
    from: Temporal.Instant.from('2026-11-15T14:00:00Z'),
    to: Temporal.Instant.from('2026-11-22T14:00:00Z'),
  },
  generatedAt: NOW,
  counts: {
    paid: 400,
    toShip: 20,
    shipped: 60,
    delivered: 300,
    cancelled: 12,
    refunded: 8,
    cancelledRateBp: 300,
    refundedRateBp: 200,
  },
  sameDayShare: { status: 'available', sameDay: 80, paid: 400, rateBp: 2000 },
};

// The highlights (analytics section, PR 1).
const UP = { value: 150, direction: 'up' as const, state: 'ok' as const };
const RATES = { rateBp: 9_640, previousRateBp: 9_490, change: UP };
const highlight = <T>(value: T) => ({
  period: finance.period,
  currency: 'AUD',
  generatedAt: NOW,
  highlight: value,
});
const topCategory = highlight({
  status: 'available' as const,
  categoryId: id(0x61),
  salesWithTax: 6_120_000n,
  shareBp: 3_210,
  previousShareBp: 3_060,
  change: UP,
});
const deliveryResult = highlight({
  result: -114_850n,
  deliveries: 412,
  previousResult: -87_400n,
  previousDeliveries: 390,
  history: { finished: true, completeFrom: null },
});
const ownTax = highlight({
  ...{ status: 'registered' as const, history: 'complete' as const, counted: null },
  since: '2026-07-01' as never,
  figures: {
    ...{ rows: [], incomplete: true, waiting: 1, waitingSides: ['collected' as const] },
    ...{ ordersWithUnknownFees: 0, notClaimedInOtherCurrencies: 0 },
    deliveryTaxWhileNotRegistered: 0n,
    ...{ feesInOtherCurrencies: 0, totals: { collected: 5_000n, paid: 6_200n, toPay: -1_200n } },
  },
});
const paidOrders = highlight({
  current: { window: orderStatus.window, paid: 400 },
  previous: {
    window: { from: orderStatus.window.from.subtract({ hours: 168 }), to: orderStatus.window.from },
    paid: 500,
  },
});

const CATALOG_VIEW = 'catalog.product.view' as PermissionKey;
const SELLERS_VIEW = 'sellers.seller.view' as PermissionKey;
const CERTS_VIEW = 'certification.seller-certificate.view' as PermissionKey;
const DISPUTES_VIEW = 'commission-payouts.dispute.view' as PermissionKey;
const queueCount = (count: number) =>
  ok({ count, overdue: 0, oldestAt: null }) as ReturnType<
    typeof ok<{ count: number; overdue: number; oldestAt: null }>
  >;
let disputeQueries: { from: Temporal.Instant; to: Temporal.Instant }[] = [];
const queues = (
  overrides: {
    claims?: () => Promise<unknown>;
    unhealthy?: () => Promise<unknown>;
    listings?: () => Promise<unknown>;
    expiring?: () => Promise<unknown>;
    holds?: () => Promise<unknown>;
    disputes?: () => Promise<unknown>;
    overCap?: () => Promise<unknown>;
  } = {},
): AdminKpisDependencies['queues'] =>
  ({
    catalog: {
      claimsWithoutCertificate: overrides.claims ?? (() => Promise.resolve(queueCount(2))),
    },
    sellers: {
      unhealthySellers: overrides.unhealthy ?? (() => Promise.resolve(queueCount(14))),
    },
    ordering: { costOverCap: overrides.overCap ?? (() => Promise.resolve(queueCount(2))) },
    search: {
      liveListings:
        overrides.listings ?? (() => Promise.resolve(ok({ active: 8_412, outOfStock: 261 }))),
    },
    certification: {
      expiringCertificates:
        overrides.expiring ??
        ((_context: unknown, query: { now: Temporal.Instant }) =>
          Promise.resolve(ok({ count: 6, withinDays: 30, until: query.now.add({ hours: 744 }) }))),
    },
    commissionPayouts: {
      payoutHolds: overrides.holds ?? (() => Promise.resolve(queueCount(5))),
      disputesOpened:
        overrides.disputes ??
        ((_context: unknown, query: { from: Temporal.Instant; to: Temporal.Instant }) => {
          disputeQueries.push({ from: query.from, to: query.to });
          return Promise.resolve(ok({ count: 2 }));
        }),
    },
  }) as unknown as AdminKpisDependencies['queues'];

describe.each(TEST_MARKETS)('the admin KPIs composer in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id(0xa1),
      sessionId: id(0x10a1),
      sellerId: null,
    }),
  );
  const viewer = (keys: readonly PermissionKey[]): DashboardViewer => ({
    population: 'admin',
    sellerId: null,
    sellerAccessState: null,
    permissionKeys: keys,
  });
  let asked: string[];
  let facade: ReportingKpiFacade;
  let inputs: unknown[] = [];
  const build = (
    keys: readonly PermissionKey[],
    timeoutMs = 50,
    owners: AdminKpisDependencies['queues'] = queues(),
  ): ViewAdminKpis => {
    const deps: AdminKpisDependencies = {
      viewer: { describe: () => Promise.resolve(ok(viewer(keys))) },
      reporting: facade,
      queues: owners,
      catalog: {
        categoryTree: () =>
          Promise.resolve(
            ok([{ id: id(0x61), parentId: null, slug: 'meat', name: 'Fresh meat', depth: 0 }]),
          ),
      },
      sellers: {
        adminSellerNames: (_context: unknown, ids: readonly Id<'Seller'>[]) =>
          Promise.resolve(
            ok(
              ids.map((sellerId) => ({
                sellerId,
                storeName: sellerId === id(0x51) ? 'Al-Noor Butchery' : null,
                approved: sellerId === id(0x51),
              })),
            ),
          ),
        sellerSummaries: () => Promise.reject(new Error('an admin reads adminSellerNames')),
      },
      clock: new FixedClock(NOW),
      timeoutMs,
    };
    return new ViewAdminKpis(gate, deps);
  };

  beforeEach(() => {
    asked = [];
    disputeQueries = [];
    inputs = [];
    facade = {
      // The Market's today in the fake is 2026-11-22: a range past it is refused.
      resolvePeriod: (_context, period) =>
        typeof period !== 'string' && period.to > '2026-11-22'
          ? err({ code: 'validation.failed', fields: [{ path: 'to', code: 'future' }] })
          : ok(finance.period),
      // Read by the seller map only.
      marketplaceSellerOrders: () => Promise.reject(new Error('not a KPI section')),
      marketplaceSellerSales: () => Promise.reject(new Error('not a KPI section')),
      marketplaceOrderStatus: () => {
        asked.push('orders-by-status');
        return Promise.resolve(ok(orderStatus));
      },
      marketplaceOrdersByState: () => {
        asked.push('orders-by-state');
        return Promise.resolve(ok(ordersByState));
      },
      marketplaceMonthlyTarget: () => {
        asked.push('market-target');
        return Promise.resolve(ok(monthlyTarget));
      },
      marketplaceShoppingFunnel: () => {
        asked.push('shopping-funnel');
        return Promise.resolve(ok(shoppingFunnel));
      },
      marketplaceReviews: () => {
        asked.push('reviews');
        return Promise.resolve(ok(reviews30));
      },
      marketplaceGuestSignUps: () => {
        asked.push('guest-sign-ups');
        return Promise.resolve(ok(guestSignUps));
      },
      marketplaceZeroResultSearches: () => {
        asked.push('zero-result-searches');
        return Promise.resolve(ok(zeroResultSearches));
      },
      marketplaceAbandonedCarts: () => {
        asked.push('abandoned-carts');
        return Promise.resolve(ok(abandonedCarts));
      },
      marketplaceDeliveryCosts: () => {
        asked.push('delivery-costs');
        return Promise.resolve(ok(deliveryCosts));
      },
      marketplaceNetRevenueBreakdown: () => {
        asked.push('net-revenue');
        return Promise.resolve(ok(netRevenue));
      },
      marketplaceSellerSignUps: () => {
        asked.push('seller-sign-ups');
        return Promise.resolve(ok(sellerSignUps));
      },
      marketplaceCommission: () => {
        asked.push('commission');
        return Promise.resolve(ok(commission));
      },
      marketplaceDiscountCost: () => {
        asked.push('discount-cost');
        return Promise.resolve(ok(discountCost));
      },
      marketplaceNewBuyers: () => {
        asked.push('new-buyers');
        return Promise.resolve(ok(newBuyers));
      },
      marketplaceRunningDiscounts: () => {
        asked.push('running-discounts');
        return Promise.resolve(ok(runningDiscounts));
      },
      marketplaceCoupons: () => {
        asked.push('coupons');
        return Promise.resolve(ok(coupons));
      },
      marketplaceCampaignLinkSales: () => {
        asked.push('campaign-link-sales');
        return Promise.resolve(ok(campaignLinkSales));
      },
      marketplaceFriendReferrals: () => {
        asked.push('friend-referrals');
        return Promise.resolve(ok(friendReferrals));
      },
      marketplaceShopReferrals: () => {
        asked.push('shop-referrals');
        return Promise.resolve(ok(shopReferrals));
      },
      marketplacePointsProgram: () => {
        asked.push('points-program');
        return Promise.resolve(ok(pointsProgram));
      },
      marketplaceOperations: (_context, input) => {
        asked.push('operations');
        inputs.push(input);
        return Promise.resolve(ok(operations));
      },
      marketplaceFinance: () => {
        asked.push('finance');
        return Promise.resolve(ok(finance));
      },
      marketplaceTopCategories: () => {
        asked.push('top-categories');
        return Promise.resolve(ok(topCategories));
      },
      marketplaceTopSellers: () => {
        asked.push('top-sellers');
        return Promise.resolve(ok(topSellers));
      },
      marketplaceOnTimeRate: () => {
        asked.push('on-time-rate');
        return Promise.resolve(ok(highlight({ ...RATES, shipped: 90 })));
      },
      marketplaceActiveSellers: () => {
        asked.push('active-sellers');
        return Promise.resolve(ok(highlight({ sellers: 214, previousSellers: 201, change: UP })));
      },
      marketplaceViewersWhoPaid: () => {
        asked.push('viewers-who-paid');
        return Promise.resolve(ok(highlight({ status: 'available' as const, ...RATES })));
      },
      marketplaceTopCategory: () => {
        asked.push('top-category');
        return Promise.resolve(ok(topCategory));
      },
      marketplaceDeliveryResult: () => {
        asked.push('delivery-result');
        return Promise.resolve(ok(deliveryResult));
      },
      marketplacePaidOrders: () => {
        asked.push('paid-orders');
        return Promise.resolve(ok(paidOrders));
      },
      marketplaceOwnTax: () => {
        asked.push('own-tax');
        return Promise.resolve(ok(ownTax));
      },
      // The "now" parts have their own answer (admin-now.spec.ts).
      marketplaceTodaySales: () => Promise.reject(new Error('not a KPI section')),
      marketplaceTodayOrders: () => Promise.reject(new Error('not a KPI section')),
      // Not composed by the dashboard yet (dashboards v2, PR 6 and PR 8).
      sellerNetEarnings: () => Promise.reject(new Error('not used')),
    };
  });

  it('passes a custom range to the sections and names it custom (dashboards v2, PR 5)', async () => {
    const range = { from: '2026-10-01', to: '2026-10-31' } as const;
    const out = await build([ORDERS]).execute(admin, { period: range as never });
    expect(out.ok && out.value.period).toBe('custom');
    expect(inputs).toEqual([{ period: range }]);
  });

  it('refuses a range that ends after the Market today once, before any section is asked', async () => {
    const out = await build([ORDERS, MONEY]).execute(admin, {
      period: { from: '2026-11-20', to: '2026-11-23' } as never,
    });
    expect(out).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'to', code: 'future' }] },
    });
    expect(asked).toEqual([]);
  });

  describe('with sections named (analytics section, PR 1)', () => {
    /** Each name's place in the answer, and the owner reads it needs. */
    const SECTIONS: Record<
      AdminKpiSectionName,
      { readonly at: (answer: AdminKpisAnswer) => unknown; readonly reads: readonly string[] }
    > = {
      operations: { at: (a) => a.operations, reads: ['operations'] },
      finance: { at: (a) => a.finance, reads: ['finance'] },
      'orders-by-status': { at: (a) => a.ordersByStatus, reads: ['orders-by-status'] },
      'orders-by-state': { at: (a) => a.ordersByState, reads: ['orders-by-state'] },
      'market-target': { at: (a) => a.marketTarget, reads: ['market-target'] },
      'shopping-funnel': { at: (a) => a.shoppingFunnel, reads: ['shopping-funnel'] },
      'zero-result-searches': { at: (a) => a.zeroResultSearches, reads: ['zero-result-searches'] },
      'discount-cost': { at: (a) => a.discountCost, reads: ['discount-cost'] },
      'new-buyers': { at: (a) => a.newBuyers, reads: ['new-buyers'] },
      'running-discounts': { at: (a) => a.runningDiscounts, reads: ['running-discounts'] },
      coupons: { at: (a) => a.coupons, reads: ['coupons'] },
      'campaign-link-sales': { at: (a) => a.campaignLinkSales, reads: ['campaign-link-sales'] },
      'friend-referrals': { at: (a) => a.friendReferrals, reads: ['friend-referrals'] },
      'shop-referrals': { at: (a) => a.shopReferrals, reads: ['shop-referrals'] },
      'points-program': { at: (a) => a.pointsProgram, reads: ['points-program'] },
      'delivery-costs': { at: (a) => a.deliveryCosts, reads: ['cost-over-cap', 'delivery-costs'] },
      'net-revenue': { at: (a) => a.netRevenue, reads: ['net-revenue'] },
      commission: { at: (a) => a.commission, reads: ['commission'] },
      'abandoned-carts': { at: (a) => a.abandonedCarts, reads: ['abandoned-carts'] },
      reviews: { at: (a) => a.reviews, reads: ['reviews'] },
      'guest-sign-ups': { at: (a) => a.guestSignUps, reads: ['guest-sign-ups'] },
      'seller-sign-ups': { at: (a) => a.sellerSignUps, reads: ['seller-sign-ups'] },
      'top-sellers': { at: (a) => a.topSellers, reads: ['top-sellers'] },
      'top-categories': { at: (a) => a.topCategories, reads: ['top-categories'] },
      'uncertified-listings': { at: (a) => a.health?.uncertifiedListings, reads: ['claims'] },
      'sellers-at-risk': { at: (a) => a.health?.sellersAtRisk, reads: ['unhealthy'] },
      listings: { at: (a) => a.health?.listings, reads: ['listings'] },
      'certificates-expiring': { at: (a) => a.health?.certificatesExpiring, reads: ['expiring'] },
      'payouts-on-hold': { at: (a) => a.health?.payoutsOnHold, reads: ['holds'] },
      // Its denominator is read for it, and stays out of the answer.
      'dispute-rate': { at: (a) => a.health?.disputeRate, reads: ['disputes', 'orders-by-status'] },
      'highlight-sales': { at: (a) => a.highlights?.sales, reads: ['top-category'] },
      'highlight-orders': { at: (a) => a.highlights?.orders, reads: ['on-time-rate'] },
      'highlight-delivery-costs': {
        at: (a) => a.highlights?.deliveryCosts,
        reads: ['delivery-result'],
      },
      'highlight-sellers': { at: (a) => a.highlights?.sellers, reads: ['active-sellers'] },
      'highlight-catalogue': { at: (a) => a.highlights?.catalogue, reads: ['listings'] },
      'highlight-customers': { at: (a) => a.highlights?.customers, reads: ['viewers-who-paid'] },
      'highlight-marketing': { at: (a) => a.highlights?.marketing, reads: ['discount-cost'] },
      // The chargebacks of the period and of the one before.
      'highlight-finance': {
        at: (a) => a.highlights?.finance,
        reads: ['disputes', 'disputes', 'paid-orders'],
      },
      'highlight-tax': { at: (a) => a.highlights?.tax, reads: ['own-tax'] },
    };
    const NAMES = Object.keys(SECTIONS) as AdminKpiSectionName[];
    const HIGHLIGHTS = NAMES.filter((name) => name.startsWith('highlight-'));
    const EVERY_KEY = [...new Set(Object.values(ADMIN_KPI_SECTION_KEYS).flat())];
    const tracked = () => {
      const note = (name: string, answer: unknown) => () => {
        asked.push(name);
        return Promise.resolve(answer);
      };
      return queues({
        claims: note('claims', queueCount(2)),
        unhealthy: note('unhealthy', queueCount(14)),
        listings: note('listings', ok({ active: 10, outOfStock: 1 })),
        expiring: note('expiring', ok({ count: 6, withinDays: 30 })),
        holds: note('holds', queueCount(5)),
        disputes: note('disputes', ok({ count: 2 })),
        overCap: note('cost-over-cap', queueCount(2)),
      });
    };
    const read = async (
      keys: readonly PermissionKey[],
      sections: readonly AdminKpiSectionName[] | null,
      timeoutMs?: number,
    ) => {
      const out = await build(keys, timeoutMs, tracked()).execute(admin, {
        period: '7d',
        sections: sections === null ? null : new Set(sections),
      });
      if (!out.ok) throw new Error('expected an answer');
      return out.value;
    };

    it('reads every section but the highlights and the net revenue when none is named', async () => {
      const answer = await read(EVERY_KEY, null);
      const byName = [
        ...HIGHLIGHTS,
        'net-revenue',
        'commission',
        'guest-sign-ups',
        'points-program',
        'seller-sign-ups',
      ];
      const usual = NAMES.filter((name) => !byName.includes(name));
      expect([...asked].sort()).toEqual(
        [...new Set(usual.flatMap((n) => SECTIONS[n].reads))].sort(),
      );
      for (const name of usual) expect(SECTIONS[name].at(answer)).toMatchObject({ status: 'ok' });
      expect([answer.highlights, answer.netRevenue, answer.commission]).toEqual([null, null, null]);
      expect(answer.sellerSignUps).toBeNull();
      expect(answer.pointsProgram).toBeNull();
      expect(adminKpisBody({ ...answer, operations: null })).toMatchObject({
        highlights: null,
        netRevenue: null,
        commission: null,
      });
    });

    it.each(NAMES)('reads and answers only %s when it is the one asked for', async (name) => {
      const answer = await read(EVERY_KEY, [name]);
      expect([...asked].sort()).toEqual(SECTIONS[name].reads);
      for (const other of NAMES) {
        const value = SECTIONS[other].at(answer) ?? null;
        if (other === name) expect(value).toMatchObject({ status: 'ok' });
        else expect(value).toBeNull();
      }
    });

    it.each(NAMES.flatMap((name) => ADMIN_KPI_SECTION_KEYS[name].map((key) => ({ name, key }))))(
      'leaves $name out, unread, for a viewer without $key, also when asked by name',
      async ({ name, key }) => {
        const answer = await read(
          EVERY_KEY.filter((held) => held !== key),
          [name],
        );
        expect(asked).toEqual([]);
        expect(SECTIONS[name].at(answer) ?? null).toBeNull();
        expect(answer.health).toBeNull();
        expect(answer.highlights).toBeNull();
      },
    );

    it('answers a viewer with one key its own sections of a mixed list, and nothing else', async () => {
      const answer = await read([SELLERS_VIEW], NAMES);
      expect(asked).toEqual(['unhealthy']);
      expect(answer.health).toEqual({
        ...NO_HEALTH,
        sellersAtRisk: { status: 'ok', count: 14 },
      });
      expect(answer.finance).toBeNull();
    });

    it('reads orders by status once for the card and the dispute rate', async () => {
      const answer = await read(EVERY_KEY, ['orders-by-status', 'dispute-rate']);
      expect([...asked].sort()).toEqual(['disputes', 'orders-by-status']);
      expect(answer.ordersByStatus).toEqual({ status: 'ok', value: orderStatus });
    });

    it('leaves the count to check out of the delivery costs without the orders key', async () => {
      const answer = await read([DELIVERY], ['delivery-costs']);
      expect(asked).toEqual(['delivery-costs']);
      expect(answer.deliveryCosts?.status).toBe('ok');
      expect(answer.deliveryCostsToCheck).toBeNull();
    });

    it('fails a slow section alone', async () => {
      facade.marketplaceFinance = () => new Promise(() => undefined);
      const answer = await read(EVERY_KEY, ['finance', 'top-sellers'], 20);
      expect(answer.finance).toEqual({ status: 'error' });
      expect(answer.topSellers?.status).toBe('ok');
    });

    it('maps the nine highlights to one figure each', async () => {
      const answer = await read(EVERY_KEY, HIGHLIGHTS);
      const money = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
      const body = adminKpisBody(answer);
      // A highlight alone still names the period.
      expect(body.period?.current).toEqual(finance.period.current);
      expect(body.highlights).toEqual({
        sales: {
          status: 'ok',
          kpis: {
            status: 'available',
            categoryId: id(0x61),
            name: 'Fresh meat',
            salesWithTax: money('6120000'),
            shareBp: 3_210,
            previousShareBp: 3_060,
            change: UP,
          },
        },
        orders: {
          status: 'ok',
          kpis: { shipped: 90, onTimeRateBp: 9_640, previousOnTimeRateBp: 9_490, change: UP },
        },
        deliveryCosts: {
          status: 'ok',
          kpis: {
            result: money('-114850'),
            deliveries: 412,
            previousResult: money('-87400'),
            previousDeliveries: 390,
            history: { finished: true, completeFrom: null },
          },
        },
        sellers: {
          status: 'ok',
          kpis: { sellersWithOrders: 214, previousSellersWithOrders: 201, change: UP },
        },
        catalogue: { status: 'ok', kpis: { active: 10, outOfStock: 1, outOfStockRateBp: 1_000 } },
        customers: {
          status: 'ok',
          kpis: {
            status: 'available',
            paidRateBp: 9_640,
            previousPaidRateBp: 9_490,
            change: UP,
          },
        },
        marketing: {
          status: 'ok',
          kpis: {
            status: 'available',
            orders: 42,
            amount: money('50000'),
            previousAmount: money('40000'),
            change: { value: 2500, direction: 'up', state: 'ok' },
          },
        },
        finance: {
          status: 'ok',
          // 2 of 400 against 2 of 500.
          kpis: {
            disputes: 2,
            paidSellerOrders: 400,
            disputeRateBp: 50,
            previousDisputeRateBp: 40,
            change: { value: 10, direction: 'up', state: 'ok' },
          },
        },
        tax: {
          status: 'ok',
          kpis: {
            ...{ status: 'registered', history: 'complete', incomplete: true, waiting: 1 },
            ...{ toPay: money('-1200'), collected: money('5000'), paid: money('6200') },
            waitingSides: ['collected'],
            ...{ income: null, limit: null, limitState: null },
          },
        },
      });
    });

    it('shows no tax amount without a figure, and the income while not registered', async () => {
      const tax = async (own: OwnTaxAnswer['highlight']) => {
        facade.marketplaceOwnTax = () => Promise.resolve(ok(highlight(own)));
        const body = adminKpisBody(await read(EVERY_KEY, ['highlight-tax']));
        return body.highlights?.tax?.kpis;
      };
      const none = { toPay: null, collected: null, paid: null, income: null, limit: null };
      expect(await tax({ status: 'unknown' })).toMatchObject({ ...none, history: null });
      expect(await tax({ status: 'registered', history: 'running' })).toMatchObject(none);
      expect(
        await tax({
          ...{ status: 'not-registered', history: 'complete', days: finance.period.current },
          figures: null,
          income: {
            ...{ income: 70n, refunded: 5n, refundsTakenOff: false },
            ...{ limit: 80n, state: 'near' },
          },
        }),
      ).toEqual({
        ...{ status: 'not-registered', history: 'complete', toPay: null, incomplete: false },
        ...{ waiting: 0, waitingSides: [], collected: null, paid: null },
        income: { amountMinor: '70', currency: 'AUD' },
        limit: { amountMinor: '80', currency: 'AUD' },
        limitState: 'near',
      });
    });

    it('counts the chargebacks of each period over the days its paid orders were counted in', async () => {
      await build(EVERY_KEY).execute(admin, {
        period: '7d',
        sections: new Set(['highlight-finance']),
      });
      expect(disputeQueries).toEqual([
        paidOrders.highlight.current.window,
        paidOrders.highlight.previous.window,
      ]);
    });

    it('holds figures of too few back, and never shows a rate of nothing as 0', async () => {
      facade.marketplaceTopCategory = () =>
        Promise.resolve(ok(highlight({ status: 'not-enough-data', orders: 3, minimum: 5 })));
      facade.marketplaceViewersWhoPaid = () =>
        Promise.resolve(ok(highlight({ status: 'not-enough-data', minimum: 20 })));
      facade.marketplacePaidOrders = () =>
        Promise.resolve(
          ok(
            highlight({
              current: { ...paidOrders.highlight.current, paid: 0 },
              previous: { ...paidOrders.highlight.previous, paid: 4 },
            }),
          ),
        );
      const { highlights } = adminKpisBody(await read(EVERY_KEY, HIGHLIGHTS));
      expect(highlights?.sales?.kpis).toEqual({
        status: 'not-enough-data',
        orders: 3,
        minimum: 5,
      });
      expect(highlights?.customers?.kpis).toEqual({ status: 'not-enough-data', minimum: 20 });
      expect(highlights?.finance?.kpis).toMatchObject({ disputeRateBp: null, change: NA });
    });

    it('fails one highlight alone: slow, thrown, or refused by its owner', async () => {
      facade.marketplaceOnTimeRate = () => new Promise(() => undefined);
      facade.marketplacePaidOrders = () => Promise.reject(new TypeError('boom'));
      facade.marketplaceDeliveryResult = () => Promise.resolve(err({ code: 'access.denied' }));
      const { highlights } = adminKpisBody(await read(EVERY_KEY, HIGHLIGHTS, 20));
      expect(highlights).toMatchObject({
        sales: { status: 'ok' },
        orders: { status: 'error' },
        deliveryCosts: null,
        sellers: { status: 'ok' },
        catalogue: { status: 'ok' },
        customers: { status: 'ok' },
        marketing: { status: 'ok' },
        finance: { status: 'error' },
      });
    });

    it('maps the net revenue: amounts only of a complete range, and its coverage always', async () => {
      const body = adminKpisBody(await read(EVERY_KEY, ['net-revenue']));
      const money = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
      expect(body.period).toMatchObject({ id: '7d' });
      expect(body.commission).toBeNull();
      expect(body.netRevenue).toEqual({
        status: 'ok',
        kpis: {
          readiness: 'ready',
          current: {
            status: 'complete',
            total: money('142000'),
            parts: {
              commission: money('190000'),
              deliveryResult: money('-4000'),
              platformDiscounts: money('11000'),
              cashbackAndCredits: money('9000'),
              platformRefunds: money('1000'),
              fees: money('21500'),
              lostDisputes: money('1500'),
            },
            creditsWithoutOrder: money('6000'),
            takeRateBp: 950,
            coverage: {
              orders: 1512,
              counted: 1496,
              leftOut: { waiting: 11, disputed: 2, unknown: 3, notRecorded: 0 },
            },
          },
          previous: {
            status: 'withheld',
            reason: 'too-few-orders',
            missing: [],
            coverage: {
              orders: 40,
              counted: 3,
              leftOut: { waiting: 37, disputed: 0, unknown: 0, notRecorded: 0 },
            },
          },
          deltas: { total: { ...NET_DELTA, state: 'na' }, takeRateBp: NET_DELTA },
          estimatedDeliveries: 212,
          accountFees: { amount: { amountMinor: '-2500', currency: 'AUD' }, readUntil: null },
        },
      });
    });

    it('answers the seller sign-ups only with both keys of the Sellers list', async () => {
      const both = [
        'sellers.seller.view',
        'identity.seller-access.view',
      ] as unknown as readonly PermissionKey[];
      for (const key of both) {
        expect((await read([key], ['seller-sign-ups'])).sellerSignUps).toBeNull();
      }
      expect(asked).toEqual([]);
      const body = adminKpisBody(await read(both, ['seller-sign-ups']));
      expect(body.sellerSignUps).toEqual({ status: 'ok', kpis: sellerSignUps.funnel });
      expect(body.period).not.toBeNull();
    });

    it('answers the commission alone to a viewer with only the money key', async () => {
      const body = adminKpisBody(await read([MONEY], ['net-revenue', 'commission']));
      expect(asked).toEqual(['commission']);
      expect(body.netRevenue).toBeNull();
      expect(body.commission).toEqual({
        status: 'ok',
        kpis: {
          current: {
            status: 'complete',
            amount: { amountMinor: '191000', currency: 'AUD' },
            orders: 1512,
            known: 1500,
          },
          previous: { status: 'withheld', reason: 'too-few-orders', orders: 40, known: 3 },
          change: { ...NET_DELTA, state: 'na' },
        },
      });
    });

    it('fails the net revenue alone', async () => {
      facade.marketplaceNetRevenueBreakdown = () => Promise.reject(new TypeError('boom'));
      const body = adminKpisBody(await read(EVERY_KEY, ['net-revenue', 'commission']));
      expect(body.netRevenue).toEqual({ status: 'error' });
      expect(body.commission?.status).toBe('ok');
    });

    it('starts no chargeback count once the time is up', async () => {
      let answerPaid: () => void = () => undefined;
      facade.marketplacePaidOrders = () =>
        new Promise((resolve) => {
          answerPaid = () => resolve(ok(paidOrders));
        });
      const answer = await read(EVERY_KEY, ['highlight-finance'], 10);
      expect(answer.highlights?.finance).toEqual({ status: 'error' });
      answerPaid();
      await new Promise(setImmediate);
      expect(asked).toEqual([]);
    });
  });

  it('asks only the sections whose keys the viewer holds', async () => {
    const out = await build([MONEY]).execute(admin, { period: '7d' });
    expect(asked.sort()).toEqual(['finance', 'top-categories', 'top-sellers']);
    expect(out.ok && out.value.operations).toBeNull();
    expect(out.ok && out.value.finance?.status).toBe('ok');
  });

  it('names the top sellers from the admin store names and never asks without the money key', async () => {
    const out = await build([MONEY]).execute(admin, { period: '7d' });
    const body = out.ok ? adminKpisBody(out.value) : null;
    expect(body?.topSellers?.kpis?.rows[0]).toMatchObject({
      storeName: 'Al-Noor Butchery',
      gmvWithTax: { amountMinor: '1842000', currency: 'AUD' },
      ordersPaid: 311,
    });
    expect(body?.topSellers?.kpis?.rows[1]?.storeName).toBeNull();
    asked.length = 0;
    const ordersOnly = await build([ORDERS]).execute(admin, { period: '7d' });
    expect(ordersOnly.ok && ordersOnly.value.topSellers).toBeNull();
    expect(asked.sort()).toEqual([
      'abandoned-carts',
      'operations',
      'orders-by-state',
      'orders-by-status',
      'shopping-funnel',
    ]);
    expect(ordersOnly.ok && ordersOnly.value.ordersByState).toEqual({
      status: 'ok',
      value: ordersByState,
    });
  });

  it('maps the orders-by-state section for the body: available, not-enough-data, error, and null without the key', async () => {
    const full = await build([ORDERS]).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    // The operations fixture is partial: map only the orders sections.
    const base = { ...full.value, operations: null };
    expect(adminKpisBody(base).ordersByState).toEqual({
      status: 'ok',
      kpis: {
        status: 'available',
        paid: 400,
        states: [{ state: 'QLD', orders: 300, shareBp: 7500 }],
        other: null,
        unknown: { orders: 100, shareBp: 2500 },
      },
    });
    const few = {
      ...base,
      ordersByState: {
        status: 'ok' as const,
        value: {
          ...ordersByState,
          byState: { status: 'not-enough-data' as const, paid: 3, minimum: 5 },
        },
      },
    };
    expect(adminKpisBody(few).ordersByState).toEqual({
      status: 'ok',
      kpis: { status: 'not-enough-data', paid: 3, minimum: 5 },
    });
    expect(adminKpisBody({ ...base, ordersByState: { status: 'error' } }).ordersByState).toEqual({
      status: 'error',
    });
    const none = await build([]).execute(admin, { period: '7d' });
    expect(none.ok && none.value.ordersByState).toBeNull();
    // A failing section leaves the others answering.
    facade.marketplaceOrdersByState = () => Promise.reject(new TypeError('boom'));
    const failed = await build([ORDERS]).execute(admin, { period: '7d' });
    expect(failed.ok && failed.value.ordersByState).toEqual({ status: 'error' });
    expect(failed.ok && failed.value.ordersByStatus?.status).toBe('ok');
  });

  it('asks the reviews card only with reviews.settings.view, and maps off, not-enough-data and error', async () => {
    const none = await build([ORDERS, MONEY]).execute(admin, { period: '7d' });
    expect(none.ok && none.value.reviews).toBeNull();
    expect(asked).not.toContain('reviews');
    asked.length = 0;
    const full = await build([REVIEWS]).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    expect(asked).toEqual(['reviews']);
    expect(adminKpisBody(full.value).reviews).toEqual({
      status: 'ok',
      period: {
        current: { from: '2026-10-24', to: '2026-11-22' },
        previous: { from: '2026-09-24', to: '2026-10-23' },
      },
      kpis: {
        status: 'available',
        reviews: 10,
        reviewsChange: { value: 2500, direction: 'up', state: 'ok' },
        averageTimes100: 360,
        averageChangeTimes100: NA,
        histogram: [1, 1, 2, 3, 3],
        lowStarShareBp: 2000,
        lowStarShareChange: NA,
      },
    });
    const withReviews = (reviews: unknown) => ({
      ...full.value,
      reviews: { status: 'ok' as const, value: { ...reviews30, reviews } as never },
    });
    expect(adminKpisBody(withReviews({ status: 'off' })).reviews?.kpis).toEqual({ status: 'off' });
    expect(
      adminKpisBody(withReviews({ status: 'not-enough-data', minimum: 5 })).reviews?.kpis,
    ).toEqual({ status: 'not-enough-data', minimum: 5 });
    facade.marketplaceReviews = () => Promise.reject(new TypeError('boom'));
    const failed = await build([REVIEWS]).execute(admin, { period: '7d' });
    expect(failed.ok && failed.value.reviews).toEqual({ status: 'error' });
  });

  it('maps the guest sign-up test for the body, hidden numbers as null, and its failure', async () => {
    const keys = [...ADMIN_KPI_SECTION_KEYS['guest-sign-ups']];
    const read = async () => {
      const out = await build(keys).execute(admin, {
        period: '7d',
        sections: new Set(['guest-sign-ups'] as const),
      });
      if (!out.ok) throw new Error('expected an answer');
      return adminKpisBody(out.value).guestSignUps;
    };
    const { status, withForm, withoutForm, enoughGuests, minimumGuests } = guestSignUps.result;
    const days = { from: '2026-07-27', to: '2026-10-18' };
    expect(await read()).toEqual({
      status: 'ok',
      kpis: { status, ...days, withForm, withoutForm, enoughGuests, minimumGuests },
    });
    facade.marketplaceGuestSignUps = () =>
      Promise.resolve(ok({ ...guestSignUps, result: { status: 'no-data' } }));
    expect(await read()).toEqual({ status: 'ok', kpis: { status: 'no-data', ...days } });
    facade.marketplaceGuestSignUps = () => Promise.reject(new TypeError('boom'));
    expect(await read()).toEqual({ status: 'error' });
  });

  it('asks the market target only with the money key and the target key, and maps it for the body', async () => {
    const both = await build([MONEY, TARGET]).execute(admin, { period: '7d' });
    expect(asked).toContain('market-target');
    expect(both.ok && both.value.marketTarget).toEqual({ status: 'ok', value: monthlyTarget });
    if (!both.ok) throw new Error('expected an answer');
    expect(adminKpisBody(both.value).marketTarget).toEqual({
      status: 'ok',
      kpis: {
        month: '2026-11',
        lastMonth: '2026-10',
        timezone: 'Australia/Brisbane',
        currency: 'AUD',
        daysInMonth: 30,
        dayOfMonth: 22,
        daysLeft: 9,
        monthToDate: '19056000',
        lastMonthTotal: '22104000',
        forecast: { status: 'estimate', amount: '24860000' },
        target: '24000000',
        progressBp: 7940,
        paceBp: 10358,
        toGo: '4944000',
        perDayToGo: '549333',
        refreshedAt: null,
      },
    });
    const early = {
      ...both.value,
      marketTarget: {
        status: 'ok' as const,
        value: {
          ...monthlyTarget,
          figures: {
            ...monthlyTarget.figures,
            target: null,
            progressBp: null,
            paceBp: null,
            toGo: null,
            perDayToGo: null,
            forecast: {
              status: 'not-enough-data' as const,
              daysElapsed: 1,
              minimumDays: 3,
            },
          },
        },
      },
    };
    expect(adminKpisBody(early).marketTarget?.kpis).toMatchObject({
      target: null,
      paceBp: null,
      forecast: { status: 'not-enough-data', daysElapsed: 1, minimumDays: 3 },
    });
    for (const keys of [[MONEY], [TARGET], [ORDERS, TARGET]] as const) {
      asked.length = 0;
      const out = await build(keys).execute(admin, { period: '7d' });
      expect(out.ok && out.value.marketTarget).toBeNull();
      expect(asked).not.toContain('market-target');
    }
    // A refusal by the owner leaves it out; a failure or a slow read is `error`, alone.
    facade.marketplaceMonthlyTarget = () => Promise.resolve(err({ code: 'access.denied' }));
    const refused = await build([MONEY, TARGET]).execute(admin, { period: '7d' });
    expect(refused.ok && refused.value.marketTarget).toBeNull();
    facade.marketplaceMonthlyTarget = () => Promise.reject(new TypeError('boom'));
    const failed = await build([MONEY, TARGET]).execute(admin, { period: '7d' });
    expect(failed.ok && failed.value.marketTarget).toEqual({ status: 'error' });
    expect(failed.ok && failed.value.finance?.status).toBe('ok');
    expect(
      adminKpisBody({ ...both.value, marketTarget: { status: 'error' } }).marketTarget,
    ).toEqual({ status: 'error' });
    facade.marketplaceMonthlyTarget = () => new Promise(() => undefined);
    const slow = await build([MONEY, TARGET], 5).execute(admin, { period: '7d' });
    expect(slow.ok && slow.value.marketTarget).toEqual({ status: 'error' });
  });

  it('maps the shopping-funnel section: hidden steps stay null, not-enough-data, error, and null without the key', async () => {
    const full = await build([ORDERS]).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    const base = { ...full.value, operations: null };
    expect(adminKpisBody(base).shoppingFunnel).toEqual({
      status: 'ok',
      kpis: {
        status: 'available',
        viewed: { count: 120, rateBp: null, change: NA, rateChange: NA },
        carted: { count: 30, rateBp: 2500, change: NA, rateChange: NA },
        checkedOut: { count: 12, rateBp: 4000, change: NA, rateChange: NA },
        paid: { count: null, rateBp: null, change: NA, rateChange: NA },
        recordedDays: 6,
        periodDays: 7,
      },
    });
    const few = {
      ...base,
      shoppingFunnel: {
        status: 'ok' as const,
        value: {
          ...shoppingFunnel,
          funnel: {
            status: 'not-enough-data' as const,
            minimum: 20,
            recordedDays: 7,
            periodDays: 7,
          },
        },
      },
    };
    expect(adminKpisBody(few).shoppingFunnel).toEqual({
      status: 'ok',
      kpis: { status: 'not-enough-data', minimum: 20, recordedDays: 7, periodDays: 7 },
    });
    const none = await build([MONEY]).execute(admin, { period: '7d' });
    expect(none.ok && none.value.shoppingFunnel).toBeNull();
    facade.marketplaceShoppingFunnel = () => Promise.reject(new TypeError('boom'));
    const failed = await build([ORDERS]).execute(admin, { period: '7d' });
    expect(failed.ok && failed.value.shoppingFunnel).toEqual({ status: 'error' });
    expect(failed.ok && failed.value.ordersByState?.status).toBe('ok');
  });

  it('maps the discount-cost section: money as strings, not-enough-data, error, and null without both keys', async () => {
    const full = await build([MONEY, PROMO_MANAGE]).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    const money = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
    expect(adminKpisBody(full.value).discountCost).toEqual({
      status: 'ok',
      kpis: {
        status: 'available',
        orders: 42,
        amount: money('50000'),
        platformShare: money('30000'),
        sellerShare: money('20000'),
        platformShareBp: 6000,
        gmvShareBp: 900,
        change: { value: 2500, direction: 'up', state: 'ok' },
        previousAmount: money('40000'),
        byKind: [
          {
            kind: 'promotion',
            uses: 40,
            amount: money('40000'),
            platformShare: money('20000'),
            shareBp: 8000,
          },
          {
            kind: 'first-order',
            uses: 5,
            amount: money('10000'),
            platformShare: money('10000'),
            shareBp: 2000,
          },
          // A kind of 1 to 4 uses is held back whole, and so is a released of 1 to 4 orders.
          { kind: 'free-shipping', uses: null, amount: null, platformShare: null, shareBp: null },
        ],
        released: null,
        returned: { orders: 5, amount: money('900') },
        refundsCounted: true,
      },
    });
    const few = {
      ...full.value,
      discountCost: {
        status: 'ok' as const,
        value: {
          ...discountCost,
          cost: { status: 'not-enough-data' as const, orders: 3, minimum: 5 },
        },
      },
    };
    expect(adminKpisBody(few).discountCost).toEqual({
      status: 'ok',
      kpis: { status: 'not-enough-data', orders: 3, minimum: 5 },
    });
    // Either key alone leaves the section out: spend is for promotion managers with the money key.
    for (const keys of [[ORDERS], [MONEY], [PROMO_MANAGE]]) {
      asked.length = 0;
      const none = await build(keys).execute(admin, { period: '7d' });
      expect(none.ok && none.value.discountCost).toBeNull();
      expect(asked).not.toContain('discount-cost');
    }
    facade.marketplaceDiscountCost = () => Promise.reject(new TypeError('boom'));
    const failed = await build([MONEY, PROMO_MANAGE]).execute(admin, { period: '7d' });
    expect(failed.ok && failed.value.discountCost).toEqual({ status: 'error' });
    expect(failed.ok && failed.value.finance?.status).toBe('ok');
    // The owner refusing the key leaves the section out, like a key the viewer lacks.
    facade.marketplaceDiscountCost = () => Promise.resolve(err({ code: 'access.denied' }));
    const refused = await build([MONEY, PROMO_MANAGE]).execute(admin, { period: '7d' });
    expect(refused.ok && refused.value.discountCost).toBeNull();
  });

  it('maps the delivery-costs section, and leaves it out for a viewer with every key but its own', async () => {
    const full = await build([DELIVERY, ORDERS]).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    const money = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
    const kpis = {
      deliveries: 412,
      result: money('-114850'),
      previousResult: money('-87400'),
      previousDeliveries: 390,
      buyersPaid: money('364350'),
      courierCost: money('479200'),
      freeDelivery: money('144150'),
      freeDeliveries: 137,
      averageCost: money('1163'),
      notInResult: { waiting: 14, unknown: 3, notRecorded: 0, notCounted: 9 },
      history: { finished: false, completeFrom: '2026-11-20' },
      costsToCheck: { status: 'ok', count: 2 },
    };
    const base = { ...full.value, operations: null };
    expect(adminKpisBody(base).deliveryCosts).toEqual({ status: 'ok', kpis });
    // The count to check is about orders, so it needs their key too.
    const alone = await build([DELIVERY]).execute(admin, { period: '7d' });
    if (!alone.ok) throw new Error('expected an answer');
    expect(adminKpisBody(alone.value)).toMatchObject({
      deliveryCosts: { status: 'ok', kpis: { ...kpis, costsToCheck: null } },
      period: { id: '7d' },
    });
    asked.length = 0;
    const none = await build([ORDERS, MONEY, PROMO_MANAGE, REVIEWS, TARGET]).execute(admin, {
      period: '7d',
    });
    expect(none.ok && [none.value.deliveryCosts, none.value.deliveryCostsToCheck]).toEqual([
      null,
      null,
    ]);
    expect(asked).not.toContain('delivery-costs');
    facade.marketplaceDeliveryCosts = () => Promise.reject(new TypeError('boom'));
    const failed = await build([DELIVERY, ORDERS]).execute(admin, { period: '7d' });
    if (!failed.ok) throw new Error('expected an answer');
    expect(adminKpisBody({ ...failed.value, operations: null }).deliveryCosts).toEqual({
      status: 'error',
    });
    expect(failed.value.ordersByState?.status).toBe('ok');
  });

  it('maps the abandoned-carts section: approximate value as a string, not-enough-data, error, and null without the key', async () => {
    const full = await build([ORDERS]).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    const base = { ...full.value, operations: null };
    expect(adminKpisBody(base).abandonedCarts).toEqual({
      status: 'ok',
      kpis: {
        status: 'available',
        carts: 42,
        approximateValue: { amountMinor: '412600', currency: 'AUD' },
        asOfDay: '2026-11-23',
        change: NA,
        recordedDays: 6,
        periodDays: 7,
      },
    });
    const few = {
      ...base,
      abandonedCarts: {
        status: 'ok' as const,
        value: {
          ...abandonedCarts,
          abandonedCarts: {
            status: 'not-enough-data' as const,
            minimum: 5,
            recordedDays: 7,
            periodDays: 7,
          },
        },
      },
    };
    expect(adminKpisBody(few).abandonedCarts).toEqual({
      status: 'ok',
      kpis: { status: 'not-enough-data', minimum: 5, recordedDays: 7, periodDays: 7 },
    });
    const none = await build([MONEY]).execute(admin, { period: '7d' });
    expect(none.ok && none.value.abandonedCarts).toBeNull();
    facade.marketplaceAbandonedCarts = () => Promise.reject(new TypeError('boom'));
    const failed = await build([ORDERS]).execute(admin, { period: '7d' });
    expect(failed.ok && failed.value.abandonedCarts).toEqual({ status: 'error' });
    expect(failed.ok && failed.value.shoppingFunnel?.status).toBe('ok');
  });

  it('maps the new buyers and the running discounts, and leaves them out without either key', async () => {
    const full = await build([MONEY, PROMO_MANAGE]).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    const body = adminKpisBody(full.value);
    const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
    expect(body.newBuyers).toEqual({
      status: 'ok',
      kpis: {
        ...newBuyers.buyers,
        firstOrderDiscount: {
          status: 'available',
          costPerNewBuyer: aud('450'),
          orders: 12,
          shareBp: 6000,
        },
      },
    });
    expect(body.runningDiscounts?.kpis).toMatchObject({
      running: 7,
      rows: [
        {
          name: 'Spring',
          seller: { storeName: 'Noor' },
          endsAt: '2026-12-01T00:00:00Z',
          budget: { amount: aud('10000'), spent: aud('8500'), percent: 85, level: 'warning' },
          figures: { orders: 9, sales: aud('90000'), cost: aud('9000') },
        },
        {
          key: 'free-shipping',
          name: null,
          endsAt: null,
          budget: null,
          figures: { status: 'not-enough-data', minimum: 5 },
        },
      ],
    });
    expect(() => JSON.stringify(body)).not.toThrow();
    for (const keys of [[MONEY], [PROMO_MANAGE]]) {
      const none = await build(keys).execute(admin, { period: '7d' });
      expect(none.ok && [none.value.newBuyers, none.value.runningDiscounts]).toEqual([null, null]);
    }
    facade.marketplaceNewBuyers = () => Promise.reject(new TypeError('boom'));
    const failed = await build([MONEY, PROMO_MANAGE]).execute(admin, { period: '7d' });
    expect(failed.ok && failed.value.newBuyers).toEqual({ status: 'error' });
    expect(failed.ok && failed.value.runningDiscounts?.status).toBe('ok');
  });

  it('maps the coupons, says off without figures, and fails alone', async () => {
    const both = [MONEY, PROMO_MANAGE];
    const full = await build(both).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    expect(adminKpisBody(full.value).coupons).toEqual({
      status: 'ok',
      kpis: {
        ...coupons.coupons,
        amount: { amountMinor: '115000', currency: 'AUD' },
        endsSoonDays: 7,
      },
    });
    const off = {
      ...full.value,
      coupons: {
        status: 'ok' as const,
        value: { ...coupons, coupons: { status: 'off' as const } },
      },
    };
    expect(adminKpisBody(off).coupons).toEqual({ status: 'ok', kpis: { status: 'off' } });
    for (const keys of [[MONEY], [PROMO_MANAGE]]) {
      const none = await build(keys).execute(admin, { period: '7d' });
      expect(none.ok && none.value.coupons).toBeNull();
    }
    facade.marketplaceCoupons = () => Promise.reject(new TypeError('boom'));
    const failed = await build(both).execute(admin, { period: '7d' });
    expect(failed.ok && adminKpisBody(failed.value).coupons).toEqual({ status: 'error' });
    expect(failed.ok && failed.value.discountCost?.status).toBe('ok');
  });

  it('maps the sales by campaign link with the names of the links, and fails alone', async () => {
    const every = [MONEY, PROMO_MANAGE, CAMPAIGN_VIEW];
    const full = await build(every).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    const bodyOf = (linkSales: CampaignLinkSalesAnswer['linkSales']) =>
      adminKpisBody({
        ...full.value,
        campaignLinkSales: { status: 'ok', value: { ...campaignLinkSales, linkSales } },
      }).campaignLinkSales;
    expect(adminKpisBody(full.value).campaignLinkSales).toEqual({
      status: 'ok',
      kpis: {
        status: 'available',
        countsLinks: true,
        orders: 40,
        sales: { amountMinor: '226000', currency: 'AUD' },
        gmvShareBp: 1140,
        rows: [
          {
            source: 'link',
            link: LINK,
            orders: 25,
            sales: { amountMinor: '150000', currency: 'AUD' },
          },
          { source: 'partner-codes', link: null, orders: null, sales: null },
        ],
      },
    });
    const few = { status: 'not-enough-data', countsLinks: false, none: false, minimum: 5 } as const;
    expect(bodyOf({ ...few, links: [] })).toEqual({ status: 'ok', kpis: few });
    const many = { status: 'too-many-orders', countsLinks: true } as const;
    expect(bodyOf(many)).toEqual({ status: 'ok', kpis: many });
    expect(bodyOf({ status: 'off' })).toEqual({ status: 'ok', kpis: { status: 'off' } });
    for (const missing of every) {
      const keys = every.filter((key) => key !== missing);
      const none = await build(keys).execute(admin, { period: '7d' });
      expect(none.ok && none.value.campaignLinkSales).toBeNull();
    }
    facade.marketplaceCampaignLinkSales = () => Promise.reject(new TypeError('boom'));
    const failed = await build(every).execute(admin, { period: '7d' });
    expect(failed.ok && adminKpisBody(failed.value).campaignLinkSales).toEqual({ status: 'error' });
    expect(failed.ok && failed.value.discountCost?.status).toBe('ok');
  });

  it('maps the two halves of the Referrals card, each off, absent or failed by itself', async () => {
    const every = [MONEY, PROMO_MANAGE, FRIENDS_VIEW, SHOPS_VIEW];
    const answerOf = async (keys: readonly PermissionKey[]) => {
      const out = await build(keys).execute(admin, { period: '7d' });
      if (!out.ok) throw new Error('expected an answer');
      return out.value;
    };
    const money = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
    const full = await answerOf(every);
    const body = adminKpisBody(full);
    expect(body.friendReferrals).toEqual({
      status: 'ok',
      kpis: {
        status: 'available',
        invites: 124,
        firstOrders: 37,
        firstOrdersBp: 2984,
        rewards: { count: 37, amount: money('74000') },
        held: 2,
        refundsCounted: true,
      },
    });
    expect(body.shopReferrals).toEqual({
      status: 'ok',
      kpis: {
        status: 'available',
        goal: { amount: money('100000'), days: 90 },
        joined: 7,
        reached: 3,
        held: 1,
        rewards: { count: 3, amount: null },
      },
    });
    const off = { status: 'off' as const };
    const both = adminKpisBody({
      ...full,
      friendReferrals: { status: 'ok', value: { ...friendReferrals, friends: off } },
      shopReferrals: { status: 'ok', value: { ...shopReferrals, shops: off } },
    });
    const offBody = { status: 'ok', kpis: off };
    expect([both.friendReferrals, both.shopReferrals]).toEqual([offBody, offBody]);
    // Without the key of one page the server leaves out that half, and only that.
    const friendsOnly = await answerOf([MONEY, PROMO_MANAGE, FRIENDS_VIEW]);
    expect(friendsOnly.friendReferrals?.status).toBe('ok');
    expect(friendsOnly.shopReferrals).toBeNull();
    const shopsOnly = await answerOf([MONEY, PROMO_MANAGE, SHOPS_VIEW]);
    expect(shopsOnly.friendReferrals).toBeNull();
    expect(shopsOnly.shopReferrals?.status).toBe('ok');
    facade.marketplaceShopReferrals = () => Promise.reject(new TypeError('boom'));
    const failed = adminKpisBody(await answerOf(every));
    expect(failed.shopReferrals).toEqual({ status: 'error' });
    expect(failed.friendReferrals?.status).toBe('ok');
  });

  it('maps the points program, asked for by name with all three keys only', async () => {
    const every = [MONEY, PROMO_MANAGE, POINTS_VIEW];
    const sections = new Set(['points-program'] as const);
    const answerOf = async (keys: readonly PermissionKey[], named = true) => {
      const out = await build(keys).execute(admin, {
        period: '7d',
        ...(named ? { sections } : {}),
      });
      if (!out.ok) throw new Error('expected an answer');
      return out.value;
    };
    const full = await answerOf(every);
    expect(adminKpisBody(full).pointsProgram).toEqual({
      status: 'ok',
      kpis: {
        status: 'available',
        name: 'Mondapoint',
        open: true,
        given: '96200',
        used: '42000',
        usedBp: 4366,
        owed: {
          points: '318400',
          amount: { amountMinor: '318400', currency: 'AUD' },
          passed: false,
        },
        pending: '18900',
        ending: { days: 30, members: 3, points: null },
        members: 2_338,
        levels: [{ programId: 'c1', programName: 'Club', name: 'Gold', members: 88 }],
        withoutLevel: 2_250,
      },
    });
    const off = { status: 'off' as const };
    expect(
      adminKpisBody({
        ...full,
        pointsProgram: { status: 'ok', value: { ...pointsProgram, points: off } },
      }).pointsProgram,
    ).toEqual({ status: 'ok', kpis: off });
    asked.length = 0;
    expect((await answerOf(every, false)).pointsProgram).toBeNull();
    for (const missing of every) {
      const none = await answerOf(every.filter((key) => key !== missing));
      expect(none.pointsProgram).toBeNull();
    }
    expect(asked).not.toContain('points-program');
    facade.marketplacePointsProgram = () => Promise.reject(new TypeError('boom'));
    expect(adminKpisBody(await answerOf(every)).pointsProgram).toEqual({ status: 'error' });
  });

  it('maps the zero-result searches section: queries, not-enough-data, error, and null without the catalogue key', async () => {
    const full = await build([CATALOG_VIEW]).execute(admin, { period: '7d' });
    if (!full.ok) throw new Error('expected an answer');
    expect(adminKpisBody(full.value).zeroResultSearches).toEqual({
      status: 'ok',
      kpis: {
        status: 'available',
        queries: [
          { query: 'sangak bread', searches: 41, searcherDays: 22, days: 2 },
          { query: 'barberry', searches: 12, searcherDays: 10, days: 1 },
        ],
        recordedDays: 6,
        periodDays: 7,
      },
    });
    const few = {
      ...full.value,
      zeroResultSearches: {
        status: 'ok' as const,
        value: {
          ...zeroResultSearches,
          searches: {
            status: 'not-enough-data' as const,
            minimumSearchers: 10,
            recordedDays: 7,
            periodDays: 7,
          },
        },
      },
    };
    expect(adminKpisBody(few).zeroResultSearches).toEqual({
      status: 'ok',
      kpis: { status: 'not-enough-data', minimumSearchers: 10, recordedDays: 7, periodDays: 7 },
    });
    for (const keys of [[ORDERS], [MONEY]]) {
      asked.length = 0;
      const none = await build(keys).execute(admin, { period: '7d' });
      expect(none.ok && none.value.zeroResultSearches).toBeNull();
      expect(asked).not.toContain('zero-result-searches');
    }
    facade.marketplaceZeroResultSearches = () => Promise.reject(new TypeError('boom'));
    const failed = await build([CATALOG_VIEW]).execute(admin, { period: '7d' });
    expect(failed.ok && failed.value.zeroResultSearches).toEqual({ status: 'error' });
    facade.marketplaceZeroResultSearches = () => new Promise(() => undefined);
    const slow = await build([CATALOG_VIEW], 20).execute(admin, { period: '7d' });
    expect(slow.ok && slow.value.zeroResultSearches).toEqual({ status: 'error' });
  });

  it('names the top categories from the live tree, null for a category it does not have', async () => {
    const out = await build([MONEY]).execute(admin, { period: '7d' });
    const body = out.ok ? adminKpisBody(out.value) : null;
    expect(body?.topCategories?.kpis?.rows[0]).toMatchObject({
      name: 'Fresh meat',
      salesWithTax: { amountMinor: '500000', currency: 'AUD' },
      previousSalesWithTax: { amountMinor: '410000', currency: 'AUD' },
      orders: 40,
    });
    expect(body?.topCategories?.kpis?.other).toEqual({
      salesWithTax: { amountMinor: '3000', currency: 'AUD' },
      previousSalesWithTax: { amountMinor: '9000', currency: 'AUD' },
    });
    expect(body?.topCategories?.kpis?.rows[1]?.name).toBeNull();
    const ordersOnly = await build([ORDERS]).execute(admin, { period: '7d' });
    expect(ordersOnly.ok && ordersOnly.value.topCategories).toBeNull();
  });

  const NO_HEALTH = {
    uncertifiedListings: null,
    sellersAtRisk: null,
    listings: null,
    certificatesExpiring: null,
    payoutsOnHold: null,
    disputeRate: null,
  };

  it('answers the health counts the viewer may see, each under its own key', async () => {
    const both = await build([CATALOG_VIEW, SELLERS_VIEW]).execute(admin, { period: '7d' });
    expect(both.ok && both.value.health).toEqual({
      ...NO_HEALTH,
      uncertifiedListings: { status: 'ok', count: 2 },
      sellersAtRisk: { status: 'ok', count: 14 },
      listings: { status: 'ok', active: 8_412, outOfStock: 261, outOfStockRateBp: 310 },
    });
    const one = await build([SELLERS_VIEW]).execute(admin, { period: '7d' });
    expect(one.ok && one.value.health).toEqual({
      ...NO_HEALTH,
      sellersAtRisk: { status: 'ok', count: 14 },
    });
    const ordersOnly = await build([ORDERS]).execute(admin, { period: '7d' });
    expect(ordersOnly.ok && ordersOnly.value.health).toBeNull();
  });

  it('answers certificates expiring, payout holds (amount not available) and the dispute rate', async () => {
    // The operations fixture is partial; this test reads the body of the other sections.
    facade.marketplaceOperations = () => Promise.resolve(err({ code: 'access.denied' as const }));
    const out = await build([CERTS_VIEW, MONEY, DISPUTES_VIEW, ORDERS]).execute(admin, {
      period: '7d',
    });
    expect(out.ok && out.value.health).toEqual({
      ...NO_HEALTH,
      certificatesExpiring: { status: 'ok', count: 6, withinDays: 30 },
      payoutsOnHold: {
        status: 'ok',
        count: 5,
        amount: { status: 'not-available', reason: 'not-recorded' },
      },
      // 2 chargebacks over the 400 seller orders paid in the same Market days.
      disputeRate: { status: 'ok', disputes: 2, paidSellerOrders: 400, rateBp: 50 },
    });
    // The chargebacks are counted over the orders-by-status answer's own window.
    expect(disputeQueries).toEqual([orderStatus.window]);
    const body = out.ok ? adminKpisBody(out.value) : null;
    expect(body?.health?.payoutsOnHold?.amount).toEqual({
      status: 'not-available',
      reason: 'not-recorded',
    });
  });

  it('needs the orders key for the dispute rate, and answers error when its denominator failed', async () => {
    const disputesOnly = await build([DISPUTES_VIEW]).execute(admin, { period: '7d' });
    expect(disputesOnly.ok && disputesOnly.value.health).toBeNull();
    facade.marketplaceOrderStatus = () => Promise.reject(new TypeError('boom'));
    const out = await build([DISPUTES_VIEW, ORDERS]).execute(admin, { period: '7d' });
    expect(out.ok && out.value.ordersByStatus).toEqual({ status: 'error' });
    expect(out.ok && out.value.health?.disputeRate).toEqual({ status: 'error' });
    expect(disputeQueries).toEqual([]);
  });

  it('answers orders by status under the orders key, with the same-day share not available', async () => {
    // The operations fixture is partial; this test reads the body of the other sections.
    facade.marketplaceOperations = () => Promise.resolve(err({ code: 'access.denied' as const }));
    const out = await build([ORDERS]).execute(admin, { period: '7d' });
    const body = out.ok ? adminKpisBody(out.value) : null;
    expect(body?.ordersByStatus).toEqual({
      status: 'ok',
      kpis: {
        ...orderStatus.counts,
        sameDayShare: { status: 'available', sameDay: 80, paid: 400, rateBp: 2000 },
      },
    });
    for (const [share, body] of [
      [
        { status: 'not-enough-data', paid: 3, minimum: 5 },
        { status: 'not-enough-data', paid: 3, minimum: 5 },
      ],
      [
        { status: 'not-available', reason: 'method-unknown', unknownMethod: 2 },
        { status: 'not-available', reason: 'method-unknown', unknownMethod: 2 },
      ],
    ] as const) {
      facade.marketplaceOrderStatus = () =>
        Promise.resolve(ok({ ...orderStatus, sameDayShare: share }));
      const again = await build([ORDERS]).execute(admin, { period: '7d' });
      const sent = again.ok ? adminKpisBody(again.value) : null;
      expect(sent?.ordersByStatus?.kpis?.sameDayShare).toEqual(body);
    }
    const moneyOnly = await build([MONEY]).execute(admin, { period: '7d' });
    expect(moneyOnly.ok && moneyOnly.value.ordersByStatus).toBeNull();
  });

  it('marks the new health numbers as error when they fail, are refused or are slow', async () => {
    const deps: AdminKpisDependencies = {
      viewer: {
        describe: () =>
          Promise.resolve(ok(viewer([CATALOG_VIEW, CERTS_VIEW, MONEY, DISPUTES_VIEW, ORDERS]))),
      },
      reporting: facade,
      sellers: {
        adminSellerNames: () => Promise.resolve(ok([])),
        sellerSummaries: () => Promise.resolve(ok([])),
      },
      catalog: { categoryTree: () => Promise.resolve(ok([])) },
      queues: queues({
        listings: () => Promise.reject(new TypeError('boom')),
        expiring: () => Promise.resolve(err({ code: 'access.denied' as const })),
        holds: () => new Promise(() => undefined),
        disputes: () => Promise.resolve(err({ code: 'access.unavailable' as const })),
      }),
      clock: new FixedClock(NOW),
      timeoutMs: 20,
    };
    const out = await new ViewAdminKpis(gate, deps).execute(admin, { period: '7d' });
    expect(out.ok && out.value.health).toMatchObject({
      listings: { status: 'error' },
      certificatesExpiring: { status: 'error' },
      payoutsOnHold: { status: 'error' },
      disputeRate: { status: 'error' },
    });
  });

  it('marks a health count that fails, is refused or is slow as error, never zero', async () => {
    const deps: AdminKpisDependencies = {
      viewer: { describe: () => Promise.resolve(ok(viewer([CATALOG_VIEW, SELLERS_VIEW]))) },
      reporting: facade,
      sellers: {
        adminSellerNames: () => Promise.resolve(ok([])),
        sellerSummaries: () => Promise.resolve(ok([])),
      },
      catalog: { categoryTree: () => Promise.resolve(ok([])) },
      queues: queues({
        claims: () => Promise.reject(new TypeError('boom')),
        unhealthy: () => new Promise(() => undefined),
      }),
      clock: new FixedClock(NOW),
      timeoutMs: 20,
    };
    const out = await new ViewAdminKpis(gate, deps).execute(admin, { period: '7d' });
    const body = out.ok ? adminKpisBody(out.value) : null;
    expect(body?.health).toEqual({
      ...NO_HEALTH,
      uncertifiedListings: { status: 'error' },
      sellersAtRisk: { status: 'error' },
      listings: { status: 'ok', active: 8_412, outOfStock: 261, outOfStockRateBp: 310 },
    });
  });

  it('marks a health count as error when its owner refuses the viewer', async () => {
    const deps: AdminKpisDependencies = {
      viewer: { describe: () => Promise.resolve(ok(viewer([CATALOG_VIEW, SELLERS_VIEW]))) },
      reporting: facade,
      sellers: {
        adminSellerNames: () => Promise.resolve(ok([])),
        sellerSummaries: () => Promise.resolve(ok([])),
      },
      catalog: { categoryTree: () => Promise.resolve(ok([])) },
      queues: queues({
        claims: () => Promise.resolve(err({ code: 'access.denied' as const })),
      }),
      clock: new FixedClock(NOW),
      timeoutMs: 50,
    };
    const out = await new ViewAdminKpis(gate, deps).execute(admin, { period: '7d' });
    const body = out.ok ? adminKpisBody(out.value) : null;
    expect(body?.health?.uncertifiedListings).toEqual({ status: 'error' });
    expect(body?.health?.sellersAtRisk?.status).toBe('ok');
  });

  it('maps a health section to the response body with its counts', async () => {
    const out = await build([CATALOG_VIEW, SELLERS_VIEW], 50).execute(admin, { period: '7d' });
    const body = out.ok ? adminKpisBody(out.value) : null;
    expect(body?.health).toMatchObject({
      uncertifiedListings: { status: 'ok' },
      sellersAtRisk: { status: 'ok' },
    });
  });

  it('keeps the money when the store names cannot be read', async () => {
    const deps: AdminKpisDependencies = {
      viewer: { describe: () => Promise.resolve(ok(viewer([MONEY]))) },
      reporting: facade,
      sellers: {
        adminSellerNames: () => Promise.reject(new TypeError('boom')),
        sellerSummaries: () => Promise.reject(new TypeError('boom')),
      },
      catalog: { categoryTree: () => Promise.reject(new TypeError('boom')) },
      queues: queues(),
      clock: new FixedClock(NOW),
      timeoutMs: 50,
    };
    const out = await new ViewAdminKpis(gate, deps).execute(admin, { period: '7d' });
    const body = out.ok ? adminKpisBody(out.value) : null;
    expect(body?.topSellers?.status).toBe('ok');
    expect(body?.topSellers?.kpis?.rows.every((row) => row.storeName === null)).toBe(true);
  });

  it('leaves a section out when its owner refuses, and marks a slow one as error', async () => {
    facade.marketplaceOperations = () => Promise.resolve(err({ code: 'access.denied' as const }));
    facade.marketplaceFinance = () => new Promise(() => undefined);
    const out = await build([ORDERS, MONEY], 20).execute(admin, { period: '7d' });
    expect(out.ok && out.value.operations).toBeNull();
    expect(out.ok && out.value.finance).toEqual({ status: 'error' });
  });

  it('marks a slow discount cost as error and keeps finance', async () => {
    facade.marketplaceDiscountCost = () => new Promise(() => undefined);
    const out = await build([MONEY, PROMO_MANAGE], 20).execute(admin, { period: '7d' });
    expect(out.ok && out.value.discountCost).toEqual({ status: 'error' });
    expect(out.ok && out.value.finance?.status).toBe('ok');
  });

  it('marks a section that throws as error and keeps the other', async () => {
    facade.marketplaceOperations = () => Promise.reject(new TypeError('boom'));
    const out = await build([ORDERS, MONEY]).execute(admin, { period: '30d' });
    expect(out.ok && out.value.operations).toEqual({ status: 'error' });
    expect(out.ok && out.value.finance?.status).toBe('ok');
  });

  it('writes money as minor-unit strings and keeps null for an average with no order', async () => {
    const out = await build([MONEY]).execute(admin, { period: '7d' });
    if (!out.ok) throw new Error('expected ok');
    const body = adminKpisBody(out.value);
    expect(body.periodId).toBe('7d');
    expect(body.finance?.kpis?.current.gmvWithTax).toEqual({
      amountMinor: '123456',
      currency: 'AUD',
    });
    expect(body.finance?.kpis?.current.averageOrderWithTax).toBeNull();
    expect(body.finance?.kpis?.series[0]).toMatchObject({ gmvWithTax: '5' });
    expect(body.operations).toBeNull();
    expect(() => JSON.stringify(body)).not.toThrow();
  });

  it('refuses a seller session and a viewer of another population, and asks nobody', async () => {
    const seller = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id(0xb1),
        sessionId: id(0x10b1),
        sellerId: id(0x5e11),
      }),
    );
    const out = await build([ORDERS, MONEY]).execute(seller, { period: '7d' });
    expect(out.ok).toBe(false);
    expect(asked).toEqual([]);
  });
});

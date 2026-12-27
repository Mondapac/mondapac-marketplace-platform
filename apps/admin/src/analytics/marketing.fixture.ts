import type {
  AdminKpis,
  CampaignLinkSalesKpis,
  CouponsKpis,
  DiscountCostKpis,
  FriendReferralsKpis,
  KpiMoney,
  LinkSalesRow,
  NewBuyersKpis,
  PointsProgramKpis,
  RunningDiscount,
  RunningFigures,
  ShopReferralsKpis,
} from '../dashboard/kpi-types.ts';

// Answers of the sections of Analytics > Marketing, for its tests and its pictures.

const aud = (minor: number): KpiMoney => ({ amountMinor: String(minor), currency: 'AUD' });
const up = (value: number) => ({ value, direction: 'up' as const, state: 'ok' as const });
const none = (kind: 'first-order' | 'free-shipping' | 'coupon') => ({
  kind,
  uses: 0,
  amount: aud(0),
  platformShare: aud(0),
  shareBp: 0,
});

/** Phase 0, before the tax answer: only sellers pay, and the kinds that are off come as zeros. */
export const COST: DiscountCostKpis = {
  status: 'available',
  orders: 251,
  amount: aud(920_000),
  platformShare: aud(0),
  sellerShare: aud(920_000),
  platformShareBp: 0,
  gmvShareBp: 460,
  change: up(410),
  previousAmount: aud(883_770),
  byKind: [
    { kind: 'promotion', uses: 268, amount: aud(920_000), platformShare: aud(0), shareBp: 10_000 },
    none('first-order'),
    none('free-shipping'),
    none('coupon'),
  ],
  released: { orders: 6, amount: aud(14_200) },
  returned: { orders: 9, amount: aud(8_150) },
  refundsCounted: true,
};
/** Every kind on; the coupons were part of the promotions before they got their own row. */
export const COST_ALL: DiscountCostKpis = {
  ...COST,
  orders: 598,
  amount: aud(1_500_000),
  platformShare: aud(580_000),
  platformShareBp: 3867,
  gmvShareBp: 740,
  byKind: [
    { kind: 'promotion', uses: 176, amount: aud(805_000), platformShare: aud(0), shareBp: 5366 },
    {
      kind: 'first-order',
      uses: 108,
      amount: aud(108_000),
      platformShare: aud(108_000),
      shareBp: 720,
    },
    {
      kind: 'free-shipping',
      uses: 304,
      amount: aud(472_000),
      platformShare: aud(472_000),
      shareBp: 3147,
    },
    { kind: 'coupon', uses: 92, amount: aud(115_000), platformShare: aud(0), shareBp: 767 },
  ],
};
/** Rewards taken with points: beside the coupons. */
export const COST_POINTS: DiscountCostKpis = {
  ...COST_ALL,
  amount: aud(1_530_000),
  platformShare: aud(610_000),
  platformShareBp: 3987,
  gmvShareBp: 755,
  byKind: [
    { kind: 'promotion', uses: 176, amount: aud(805_000), platformShare: aud(0), shareBp: 5262 },
    {
      kind: 'first-order',
      uses: 108,
      amount: aud(108_000),
      platformShare: aud(108_000),
      shareBp: 706,
    },
    {
      kind: 'free-shipping',
      uses: 304,
      amount: aud(472_000),
      platformShare: aud(472_000),
      shareBp: 3085,
    },
    { kind: 'coupon', uses: 92, amount: aud(115_000), platformShare: aud(0), shareBp: 751 },
    {
      kind: 'points-reward',
      uses: 38,
      amount: aud(30_000),
      platformShare: aud(30_000),
      shareBp: 196,
    },
  ],
};
/** The first days of points: 1 to 4 rewards are held back. */
const COST_POINTS_FEW: DiscountCostKpis = {
  ...COST_POINTS,
  byKind: COST_POINTS.byKind!.map((row) =>
    row.kind === 'points-reward'
      ? { ...row, uses: null, amount: null, platformShare: null, shareBp: null }
      : row,
  ),
};
/** A Market that gives commission rewards for shop referrals. */
export const COST_REFERRALS: DiscountCostKpis = {
  ...COST_ALL,
  amount: aud(1_545_000),
  platformShare: aud(625_000),
  platformShareBp: 4045,
  byKind: [
    ...COST_ALL.byKind!,
    {
      kind: 'seller-referral',
      uses: 21,
      amount: aud(45_000),
      platformShare: aud(45_000),
      shareBp: 291,
    },
  ],
};

export const BUYERS: NewBuyersKpis = {
  newBuyers: 186,
  previousNewBuyers: 163,
  change: up(1411),
  orders: { first: 243, repeat: 2169, unknown: 0 },
  boughtAgain: {
    status: 'available',
    withinDays: 30,
    group: { from: '2026-09-24', to: '2026-10-23' },
    buyers: 172,
    boughtAgain: 54,
    rateBp: 3140,
  },
  firstOrderDiscount: null,
};
export const BUYERS_ALL: NewBuyersKpis = {
  ...BUYERS,
  orders: { ...BUYERS.orders, unknown: 41 },
  firstOrderDiscount: {
    status: 'available',
    costPerNewBuyer: aud(581),
    orders: 108,
    shareBp: 5806,
  },
  friendInvites: { status: 'available', buyers: 24, shareBp: 1290 },
};

export const COUPONS: Extract<CouponsKpis, { status: 'available' }> = {
  status: 'available',
  uses: 92,
  publicUses: 28,
  previousUses: 76,
  change: up(2105),
  amount: aud(115_000),
  endedUnused: 38,
  apology: { uses: 6, amount: aud(9_500) },
  now: { ready: 410, endingSoon: 52 },
  endsSoonDays: 7,
  refundsCounted: true,
};
const COUPONS_OFF: CouponsKpis = { status: 'off' };

const linkRow = (
  n: number,
  label: string,
  campaignName: string,
  orders: number,
  sales: number,
): LinkSalesRow => ({
  source: 'link',
  link: { id: `link-${n}`, label, campaignId: `campaign-${n}`, campaignName },
  orders,
  sales: aud(sales),
});
const sourceRow = (
  source: LinkSalesRow['source'],
  orders: number | null,
  sales = 0,
): LinkSalesRow => ({ source, link: null, orders, sales: orders === null ? null : aud(sales) });
export const LINK_SALES: Extract<CampaignLinkSalesKpis, { status: 'available' }> = {
  status: 'available',
  countsLinks: true,
  orders: 331,
  sales: aud(2_312_000),
  gmvShareBp: 1140,
  rows: [
    linkRow(1, 'Instagram bio', 'Summer barbecue', 121, 842_000),
    linkRow(2, 'Mosque noticeboard QR', 'Ramadan 2027', 64, 455_000),
    linkRow(3, 'Community newsletter', 'Ramadan 2027', 31, 214_000),
    sourceRow('other-links', 14, 96_000),
    sourceRow('partner-codes', 58, 418_000),
    sourceRow('friend-invites', 43, 287_000),
  ],
};
/** Australia now: links are not counted, codes and invites are. */
export const LINKS_OFF: CampaignLinkSalesKpis = {
  ...LINK_SALES,
  countsLinks: false,
  orders: 67,
  sales: aud(478_000),
  gmvShareBp: 236,
  rows: [sourceRow('partner-codes', 58, 418_000), sourceRow('friend-invites', 9, 60_000)],
};
/** Orders of links from before the counting was switched off, too few to show. */
export const HELD_BACK: CampaignLinkSalesKpis = {
  ...LINKS_OFF,
  orders: 70,
  sales: aud(498_000),
  rows: [
    sourceRow('other-links', null),
    sourceRow('partner-codes', 58, 418_000),
    sourceRow('friend-invites', null),
  ],
};
const noSales = (none: boolean, countsLinks: boolean): CampaignLinkSalesKpis => ({
  status: 'not-enough-data',
  countsLinks,
  none,
  minimum: 5,
});

export const FRIENDS: Extract<FriendReferralsKpis, { status: 'available' }> = {
  status: 'available',
  invites: 124,
  firstOrders: 37,
  firstOrdersBp: 2984,
  rewards: { count: 74, amount: aud(74_000) },
  held: 2,
  refundsCounted: true,
};
/** Its rewards are the row of {@link COST_REFERRALS}. */
export const SHOPS: Extract<ShopReferralsKpis, { status: 'available' }> = {
  status: 'available',
  joined: 7,
  reached: 3,
  goal: { amount: aud(100_000), days: 90 },
  rewards: { count: 21, amount: aud(45_000) },
  held: 1,
};
const referrals = (friends: FriendReferralsKpis, shops: ShopReferralsKpis) => ({
  friendReferrals: { status: 'ok' as const, kpis: friends },
  shopReferrals: { status: 'ok' as const, kpis: shops },
});

export const POINTS: Extract<PointsProgramKpis, { status: 'available' }> = {
  status: 'available',
  name: 'Mondapoint',
  open: true,
  given: '96200',
  used: '42000',
  usedBp: 4366,
  owed: { points: '318400', amount: aud(318_400), passed: false },
  pending: '18900',
  ending: { days: 30, members: 212, points: '5200' },
  members: 2_338,
  levels: [
    { programId: 'club', programName: 'Mondapac Club', name: 'Bronze', members: 1_940 },
    { programId: 'club', programName: 'Mondapac Club', name: 'Silver', members: 310 },
    { programId: 'club', programName: 'Mondapac Club', name: 'Gold', members: 88 },
  ],
  withoutLevel: 0,
};
/** A young program: 1 to 4 customers used points or are about to lose them. */
export const POINTS_HELD: typeof POINTS = {
  ...POINTS,
  used: null,
  usedBp: null,
  owed: { points: '4180', amount: null, passed: null },
  ending: { days: 30, members: 3, points: null },
  members: 41,
  levels: [{ programId: 'club', programName: 'Mondapac Club', name: 'Bronze', members: 36 }],
  withoutLevel: 5,
};
/** Closed after it ran, with more owed than the warning level. */
export const POINTS_CLOSED: typeof POINTS = {
  ...POINTS,
  open: false,
  given: '0',
  used: '0',
  usedBp: null,
  owed: { points: '1318400', amount: aud(1_318_400), passed: true },
  pending: '0',
  ending: null,
  levels: null,
  withoutLevel: null,
};
const points = (kpis: PointsProgramKpis) => ({
  ...ALL_ON,
  pointsProgram: { status: 'ok' as const, kpis },
});
const POINTS_FEW: PointsProgramKpis = {
  status: 'not-enough-data',
  name: 'Mondapoint',
  open: true,
  none: false,
  minimum: 5,
};

const figures = (orders: number, sales: number, cost: number): RunningFigures => ({
  status: 'available',
  orders,
  sales: aud(sales),
  salesIncomplete: false,
  cost: aud(cost),
});
const budget = (percent: number, amount: number, period: 'total' | 'month' = 'total') => ({
  period,
  amount: aud(amount),
  spent: aud(Math.round((amount * percent) / 100)),
  percent,
  level:
    percent >= 100 ? ('used-up' as const) : percent >= 80 ? ('warning' as const) : ('ok' as const),
});
const shop = (
  key: string,
  type: RunningDiscount['type'],
  name: string,
  storeName: string | null,
  rest: Pick<RunningDiscount, 'endsAt' | 'budget' | 'figures'>,
): RunningDiscount => ({
  key,
  source: 'promotion',
  type,
  name,
  seller: { id: `5e11e4${key.slice(6)}`, storeName },
  payer: 'SELLER',
  ...rest,
});
export const LAMB = shop(
  '0198aaaa-0000-7000-8000-000000000001',
  'SELLER_SALE',
  '10% off lamb',
  'Al-Noor Butchery',
  {
    endsAt: '2027-01-02T02:00:00Z',
    budget: null,
    figures: figures(96, 624_000, 62_400),
  },
);
export const NUTS = shop(
  '0198aaaa-0000-7000-8000-000000000002',
  'MULTI_BUY',
  'Nuts, 3 for 2',
  'Tehran Grocer',
  {
    endsAt: '2026-12-31T02:00:00Z',
    budget: budget(75, 100_000),
    figures: figures(71, 298_000, 74_500),
  },
);
export const SWEETS = shop(
  '0198aaaa-0000-7000-8000-000000000003',
  'CART_CODE',
  '$5 off sweets',
  'Bosphorus Bakery',
  {
    endsAt: '2026-12-28T02:00:00Z',
    budget: budget(88, 25_000),
    figures: figures(44, 187_000, 22_000),
  },
);
export const CAMPAIGN: RunningDiscount = {
  key: '0198aaaa-0000-7000-8000-000000000004',
  source: 'promotion',
  type: 'CO_FUNDED_CAMPAIGN',
  name: 'Summer barbecue',
  seller: null,
  payer: 'CO_FUNDED',
  endsAt: '2027-01-10T02:00:00Z',
  budget: budget(61, 400_000),
  figures: { ...figures(318, 2_438_000, 244_000), salesIncomplete: true } as RunningFigures,
};
export const FREE_DELIVERY: RunningDiscount = {
  key: 'free-shipping',
  source: 'market-setting',
  type: 'FREE_SHIPPING',
  name: null,
  seller: null,
  payer: 'PLATFORM',
  endsAt: null,
  budget: null,
  figures: figures(304, 4_190_000, 340_000),
};
export const FIRST_ORDER: RunningDiscount = {
  ...FREE_DELIVERY,
  key: 'first-order',
  type: 'FIRST_ORDER',
  budget: budget(86, 125_000, 'month'),
  figures: figures(108, 812_000, 108_000),
};

type Answer = Pick<
  AdminKpis,
  | 'discountCost'
  | 'newBuyers'
  | 'runningDiscounts'
  | 'coupons'
  | 'campaignLinkSales'
  | 'friendReferrals'
  | 'shopReferrals'
  | 'pointsProgram'
>;
const answer = (
  cost: DiscountCostKpis,
  buyers: NewBuyersKpis,
  running: number,
  rows: readonly RunningDiscount[],
  coupons: CouponsKpis = COUPONS_OFF,
  linkSales: CampaignLinkSalesKpis = noSales(true, false),
): Answer => ({
  discountCost: { status: 'ok', kpis: cost },
  newBuyers: { status: 'ok', kpis: buyers },
  runningDiscounts: { status: 'ok', kpis: { running, rows } },
  coupons: { status: 'ok', kpis: coupons },
  campaignLinkSales: { status: 'ok', kpis: linkSales },
  ...referrals({ status: 'off' }, { status: 'off' }),
  pointsProgram: { status: 'ok', kpis: { status: 'off' } },
});
const PREPARING = { status: 'preparing' as const };
const FEW = { status: 'not-enough-data' as const, minimum: 5 };
const again = { withinDays: 30, group: BUYERS.boughtAgain.group };

/** Before the tax answer, as the page looks at the end of phase 0. */
export const PHASE_0: Answer = answer(COST, BUYERS, 3, [LAMB, NUTS, SWEETS]);
export const ALL_ON: Answer = {
  ...answer(
    COST_REFERRALS,
    BUYERS_ALL,
    17,
    [FREE_DELIVERY, CAMPAIGN, FIRST_ORDER, LAMB, NUTS],
    COUPONS,
    LINK_SALES,
  ),
  ...referrals(FRIENDS, SHOPS),
  pointsProgram: { status: 'ok', kpis: POINTS },
};
/** The first minutes after a deploy: the older orders are still being read. */
export const STILL_READING: Answer = answer(
  { ...COST_ALL, returned: null, refundsCounted: false },
  {
    ...BUYERS_ALL,
    boughtAgain: { ...again, status: 'unavailable' },
    firstOrderDiscount: PREPARING,
  },
  3,
  [FIRST_ORDER, LAMB, NUTS].map((row) => ({ ...row, figures: PREPARING })),
  { ...COUPONS, refundsCounted: false },
  LINKS_OFF,
);
/** 1 to 4 of everything. */
export const TOO_FEW: Answer = answer(
  { status: 'not-enough-data', orders: 3, minimum: 5 },
  {
    newBuyers: 3,
    previousNewBuyers: 0,
    change: { value: 0, direction: 'flat', state: 'na' },
    orders: { first: 3, repeat: 12, unknown: 0 },
    boughtAgain: { ...again, ...FEW },
    firstOrderDiscount: FEW,
  },
  2,
  [
    { ...LAMB, figures: FEW },
    { ...SWEETS, budget: budget(100, 25_000), figures: FEW },
  ],
  {
    ...COUPONS,
    uses: 3,
    publicUses: 1,
    previousUses: 0,
    change: { value: 0, direction: 'flat', state: 'na' },
    amount: null,
    endedUnused: 12,
    apology: { uses: 1, amount: null },
    now: { ready: 24, endingSoon: 2 },
  },
  noSales(false, true),
);
export const FAILED: Answer = {
  discountCost: { status: 'error' },
  newBuyers: { status: 'error' },
  runningDiscounts: { status: 'error' },
  coupons: { status: 'error' },
  campaignLinkSales: { status: 'error' },
  friendReferrals: { status: 'error' },
  shopReferrals: { status: 'error' },
  pointsProgram: { status: 'error' },
};
/** Nothing sold, nothing running. */
export const NOTHING: Answer = answer(
  { status: 'not-enough-data', orders: 0, minimum: 5 },
  {
    newBuyers: 0,
    previousNewBuyers: 0,
    change: { value: 0, direction: 'flat', state: 'na' },
    orders: { first: 0, repeat: 0, unknown: 0 },
    boughtAgain: { ...again, ...FEW },
    firstOrderDiscount: null,
  },
  0,
  [],
  {
    ...COUPONS,
    uses: 0,
    publicUses: 0,
    previousUses: 0,
    change: { value: 0, direction: 'flat', state: 'na' },
    amount: aud(0),
    endedUnused: 0,
    apology: { uses: 0, amount: aud(0) },
    now: { ready: 24, endingSoon: 0 },
  },
  noSales(true, true),
);

/** The first days of both programs, while older orders are still being read. */
export const FEW_REFERRALS = referrals(
  {
    ...FRIENDS,
    invites: 4,
    firstOrders: 1,
    firstOrdersBp: null,
    rewards: { count: 2, amount: null },
    held: 0,
    refundsCounted: false,
  },
  { ...SHOPS, joined: 2, reached: 0, rewards: { count: 0, amount: aud(0) }, held: 0 },
);

const SCENARIOS: Readonly<Record<string, Answer>> = {
  'mk-all': ALL_ON,
  'mk-points': { ...ALL_ON, discountCost: { status: 'ok', kpis: COST_POINTS } },
  'mk-points-few': { ...ALL_ON, discountCost: { status: 'ok', kpis: COST_POINTS_FEW } },
  'mk-preparing': STILL_READING,
  'mk-empty': NOTHING,
  'mk-held-back': { ...ALL_ON, campaignLinkSales: { status: 'ok', kpis: HELD_BACK } },
  'mk-ref-few': { ...ALL_ON, ...FEW_REFERRALS },
  'mk-ref-one': { ...ALL_ON, friendReferrals: { status: 'ok', kpis: { status: 'off' } } },
  'mk-ref-failed': { ...ALL_ON, shopReferrals: { status: 'error' } },
  'mk-pp-held': points(POINTS_HELD),
  'mk-pp-closed': points(POINTS_CLOSED),
  'mk-pp-owed-held': points({ ...POINTS_HELD, owed: null, pending: null }),
  'mk-pp-few': points(POINTS_FEW),
  'mk-pp-closed-few': points({ ...POINTS_FEW, open: false }),
  'mk-pp-failed': { ...ALL_ON, pointsProgram: { status: 'error' } },
  'p2-thin': TOO_FEW,
  'p2-failed': FAILED,
};
/** The answer of a picture's scenario. */
export const marketingAnswer = (scenario: string): Answer => SCENARIOS[scenario] ?? PHASE_0;

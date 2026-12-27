import type {
  BuilderPlan,
  Library,
  Piece,
  PieceField,
  PlanContent,
  Program,
  Programs,
  RefLists,
  EstimateAnswer,
  PlanSchedule,
  PlanVersions,
  PublishCheck,
} from '../src/memberships/builder/types.ts';

// Sample programs for the specs and the screenshots (test/membership-builder-shots): the start
// values of the membership plan's design, with the pieces the API lists today.

export const uuid = (n: number): string =>
  `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

const MONEY_MAX = 100_000_000;
const count = (name: string, label: string, min: number, max: number): PieceField => ({
  name,
  label,
  type: 'integer',
  unit: 'count',
  min,
  max,
});
const days: PieceField = {
  name: 'days',
  label: 'In the last days',
  type: 'integer',
  unit: 'days',
  min: 1,
  max: 366,
};
const bps = (name: string, label: string, min: number, max: number): PieceField => ({
  name,
  label,
  type: 'integer',
  unit: 'bps',
  min,
  max,
});
const amount = (name: string, label: string, minMinor: number): PieceField => ({
  name,
  label,
  type: 'money',
  minMinor,
  maxMinor: MONEY_MAX,
});
const piece = (
  key: string,
  label: string,
  audience: 'buyer' | 'seller' | 'both',
  fields: readonly PieceField[],
  state = 'planned',
): Piece => ({
  key,
  label,
  audiences: audience === 'both' ? ['buyer', 'seller'] : [audience],
  ownerModule: key.split('.')[0]!,
  state,
  fields,
});

export const LIBRARY: Library = {
  conditions: [
    piece('orders.spend', 'Spend', 'buyer', [amount('amount', 'Amount', 1), days]),
    piece('orders.count', 'Number of orders', 'buyer', [
      count('count', 'Orders', 1, 1_000),
      days,
      amount('minOrder', 'Each order from', 0),
    ]),
    piece('customers.group', 'Customer group', 'buyer', [
      { name: 'groupIds', label: 'Any of', type: 'refs', of: 'customer-group', max: 20 },
    ]),
    piece('area.service-area', 'Area', 'both', [
      { name: 'codes', label: 'Any of', type: 'refs', of: 'service-area', max: 50 },
    ]),
    piece('sellers.health-score', 'Health score', 'seller', [
      count('minScore', 'At least', 1, 100),
      {
        name: 'months',
        label: 'Months in a row',
        type: 'integer',
        unit: 'months',
        min: 1,
        max: 24,
      },
    ]),
  ],
  benefits: [
    piece(
      'assistant.seller',
      'Seller assistant',
      'seller',
      [
        { name: 'enabled', label: 'On', type: 'boolean' },
        count('messagesPerMonth', 'Messages a month', 0, 100_000),
        count('filesPerMonth', 'Files a month', 0, 10_000),
        count('rowsPerFile', 'Rows in a file', 0, 2_000),
        {
          name: 'features',
          label: 'Features',
          type: 'choices',
          options: ['price-list', 'bulk-edit', 'today', 'photo-pdf'],
          min: 0,
        },
        {
          name: 'dailySpendCapMicroUsd',
          label: 'AI spend a day',
          type: 'integer',
          unit: 'micro-usd',
          min: 0,
          max: 100_000_000,
        },
      ],
      'available',
    ),
    piece(
      'catalog.photo-studio',
      'Background removal',
      'seller',
      [
        {
          name: 'cutoutMode',
          label: 'How it runs',
          type: 'choice',
          options: ['automatic', 'manual', 'off'],
        },
        count('cutoutsPerMonth', 'Photos a month', 0, 100_000),
        {
          name: 'whenLimitReached',
          label: 'After the limit',
          type: 'choice',
          options: ['no-cutout'],
        },
      ],
      'available',
    ),
    piece('commission.rate', 'Commission rate', 'seller', [bps('rateBps', 'Rate', 0, 3_000)]),
    piece('delivery.free', 'Free delivery', 'buyer', [
      amount('minimum', 'From each seller over', 0),
      { ...count('perMonth', 'Most in a month', 1, 1_000), optional: true },
    ]),
    piece('delivery.discount', 'Delivery discount', 'buyer', [
      bps('rateBps', 'Discount', 1, 10_000),
      { name: 'when', label: 'When', type: 'choice', options: ['below-free-delivery', 'always'] },
    ]),
    piece('wallet.member-day', 'Member day credit', 'buyer', [
      bps('rateBps', 'Credit', 1, 10_000),
      {
        name: 'weekdays',
        label: 'Days',
        type: 'choices',
        options: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
        min: 1,
      },
      amount('perOrder', 'Most for an order', 1),
    ]),
    piece('promotions.coupon-pack', 'Coupons', 'buyer', [
      count('count', 'Coupons', 1, 60),
      { name: 'everyMonths', label: 'One every', type: 'integer', unit: 'months', min: 1, max: 12 },
      amount('amount', 'Value', 1),
      amount('minOrder', 'Order from', 0),
      { ...days, name: 'validDays', label: 'Valid for' },
    ]),
  ],
  tones: ['neutral', 'bronze', 'silver', 'gold', 'brand'],
  visibilities: ['public', 'invite'],
  offerKinds: ['pass', 'fee', 'invite'],
  limits: {
    conditions: 10,
    benefits: 20,
    offers: 10,
    languages: 20,
    nameLength: 60,
    descriptionLength: 500,
  },
  currency: 'AUD',
  defaultLocale: 'en',
};

export const REFS: RefLists = {
  'customer-group': [{ value: uuid(0x51), label: 'Restaurants' }],
  'service-area': [
    { value: 'brisbane', label: 'Brisbane' },
    { value: 'logan', label: 'Logan' },
  ],
};
export const LANGUAGES = [
  { code: 'en', name: 'English', direction: 'ltr' },
  { code: 'fa', name: 'Persian', direction: 'rtl' },
  { code: 'ar', name: 'Arabic', direction: 'rtl' },
] as const;

export const aud = (amountMinor: number) => ({ amountMinor, currency: 'AUD' });
export const NO_CONDITION = { mode: 'all', items: [] } as const;

export const content = (name: string, patch: Partial<PlanContent> = {}): PlanContent => ({
  presentation: { names: { en: name }, descriptions: {}, tone: 'neutral', visibility: 'public' },
  audience: NO_CONDITION,
  entryConditions: NO_CONDITION,
  stayConditions: NO_CONDITION,
  benefits: [],
  lifeCycle: { lengthDays: 90, graceDays: 0, reminderDays: [30, 7] },
  offers: [],
  ...patch,
});
const level = (name: string, spend: number, orders: number, benefits: PlanContent['benefits']) =>
  content(name, {
    presentation: {
      names: { en: name },
      descriptions: {},
      tone: name.toLowerCase(),
      visibility: 'public',
    },
    entryConditions: {
      mode: 'any',
      items: [
        { key: 'orders.spend', value: { amount: aud(spend), days: 90 } },
        { key: 'orders.count', value: { count: orders, days: 90, minOrder: aud(3_000) } },
      ],
    },
    benefits,
  });
const free = (minimum: number, perMonth: number | null) => ({
  key: 'delivery.free',
  value: { minimum: aud(minimum), perMonth },
});
const off = (rateBps: number) => ({
  key: 'delivery.discount',
  value: { rateBps, when: 'below-free-delivery' },
});
const memberDay = (rateBps: number) => ({
  key: 'wallet.member-day',
  value: { rateBps, weekdays: ['WED'], perOrder: aud(500) },
});

export const BUYER_CLUB_ID = uuid(1);
export const plan = (
  id: number,
  name: string,
  rank: number,
  draft: PlanContent | null,
  patch: Partial<BuilderPlan> = {},
): BuilderPlan => ({
  id: uuid(id),
  programId: BUYER_CLUB_ID,
  key: name.toLowerCase(),
  name,
  rank,
  isDefault: false,
  retiredAt: null,
  live: null,
  draft:
    draft === null
      ? null
      : {
          version: 4,
          basedOnNumber: patch.live?.number ?? null,
          updatedAt: '2026-12-24T01:00:00.000Z',
          updatedByAccountId: null,
          content: draft,
        },
  ...patch,
});

const GOLD = level('Gold', 50_000, 10, [free(7_900, 8), off(4_000), memberDay(500)]);
export const BUYER_CLUB: Program = {
  id: BUYER_CLUB_ID,
  key: 'buyer-club',
  name: 'Buyer club',
  audience: 'buyer',
  timeZone: 'Australia/Brisbane',
  status: 'off',
  version: 1,
  plans: [
    plan(
      0x13,
      'Gold',
      2,
      {
        ...GOLD,
        benefits: [
          ...GOLD.benefits,
          {
            key: 'promotions.coupon-pack',
            value: {
              count: 12,
              everyMonths: 1,
              amount: aud(500),
              minOrder: aud(8_000),
              validDays: 30,
            },
          },
        ],
        offers: [{ kind: 'pass', price: aud(9_900), months: 12, trialDays: 0, capacity: null }],
      },
      { live: { number: 3, publishedAt: '2026-12-01T00:00:00.000Z', content: GOLD } },
    ),
    plan(0x11, 'Bronze', 0, content('Bronze', { benefits: [free(9_900, null)] }), {
      isDefault: true,
    }),
    plan(
      0x12,
      'Silver',
      1,
      level('Silver', 25_000, 5, [free(8_900, null), off(2_000), memberDay(300)]),
    ),
  ],
};

const sellerPlan = (name: string, cap: number, fee: number | null): PlanContent =>
  content(name, {
    benefits: [
      {
        key: 'assistant.seller',
        value: {
          enabled: true,
          messagesPerMonth: 300,
          filesPerMonth: 20,
          rowsPerFile: 500,
          features: ['price-list', 'today'],
          dailySpendCapMicroUsd: cap,
        },
      },
    ],
    offers:
      fee === null
        ? []
        : [{ kind: 'fee', price: aud(fee), months: 1, trialDays: 30, capacity: null }],
  });
export const SELLER_PLANS: Program = {
  ...BUYER_CLUB,
  id: uuid(2),
  key: 'seller-plans',
  name: 'Seller plans',
  audience: 'seller',
  status: 'on',
  plans: ['Starter', 'Pro', 'Business'].map((name, rank) => ({
    ...plan(0x21 + rank, name, rank, null, { isDefault: rank === 0 }),
    programId: uuid(2),
    live: {
      number: 1,
      publishedAt: '2026-12-20T00:00:00.000Z',
      content: sellerPlan(name, 500_000 * (rank + 1), null),
    },
  })),
};

export const PROGRAMS: Programs = {
  programs: [BUYER_CLUB, SELLER_PLANS].map((program) => ({
    ...program,
    plans: program.plans.map((each) => ({
      id: each.id,
      key: each.key,
      name: each.name,
      rank: each.rank,
      isDefault: each.isDefault,
      retiredAt: each.retiredAt,
      liveNumber: each.live?.number ?? null,
      hasDraft: each.draft !== null,
    })),
  })),
};

/** Answers of the publish routes, for the Gold plan. */
export const PLAN_SCHEDULE: PlanSchedule = {
  id: uuid(0x90),
  state: 'scheduled',
  startsAt: '2027-01-31T14:00:00.000Z',
  endsAt: '2027-02-28T14:00:00.000Z',
  baseNumber: 3,
  publishedNumber: null,
  reason: 'February',
  applyNowToMembers: false,
  versionId: uuid(0x91),
};
export const PUBLISH_CHECK: PublishCheck = {
  draftVersion: 4,
  baseNumber: 3,
  draftIsOld: false,
  conflicts: [],
  changes: [
    {
      part: 'benefits',
      key: 'delivery.free',
      before: { minimum: aud(7_900), perMonth: 8 },
      after: { minimum: aud(6_900), perMonth: 8 },
      better: true,
      worse: false,
    },
    { part: 'lifeCycle', key: 'graceDays', before: 14, after: 7, better: false, worse: true },
  ],
  members: 58,
  everyoneElse: false,
  noticeDays: 30,
  earliestStart: '2027-01-23T05:10:00Z',
  timeZone: 'Australia/Brisbane',
  canApplyToMembers: false,
  reviewed: true,
  schedule: null,
};
export const BLOCKED_CHECK: PublishCheck = {
  ...PUBLISH_CHECK,
  draftIsOld: true,
  earliestStart: null,
  conflicts: [
    { code: 'benefit-planned', blocking: true, planId: uuid(0x13), path: 'benefits.0' },
    { code: 'offer-planned', blocking: true, planId: uuid(0x13), path: 'offers.0' },
    { code: 'unreachable', blocking: false, planId: uuid(0x12) },
  ],
};
export const PLAN_VERSIONS: PlanVersions = {
  planId: uuid(0x13),
  programId: uuid(1),
  liveNumber: 3,
  draftId: uuid(0x80),
  draftVersion: 4,
  versions: [
    [3, 'Winter offer'],
    [2, 'Free delivery from $79 instead of $89'],
    [1, null],
  ].map(([number, reason]) => ({
    id: uuid(0x80 + Number(number)),
    number: Number(number),
    publishedAt: `2026-${12 - 3 + Number(number)}-01T00:00:00.000Z`,
    reason: reason as string | null,
    applyNowToMembers: false,
  })),
  schedule: null,
};
export const ESTIMATE: EstimateAnswer = {
  currency: 'AUD',
  draft: {
    commissionMinor: 225_000,
    deliveryMinor: 180_000,
    creditMinor: 10_714,
    couponsMinor: 50_000,
    resultMinor: -15_714,
  },
  live: {
    commissionMinor: 225_000,
    deliveryMinor: 180_000,
    creditMinor: 10_714,
    couponsMinor: 0,
    resultMinor: 34_286,
  },
};

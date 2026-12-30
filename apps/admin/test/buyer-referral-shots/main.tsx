import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ReferralsView } from '../../src/referrals/referrals-view.tsx';
import type {
  CostCheck,
  Program,
  ReferralRow,
  ReferralTab,
  RewardTerms,
  Terms,
} from '../../src/referrals/types.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'rewards';
const viewer = scenario === 'viewer';
const ruling = scenario === 'ruling';
const empty = scenario === 'empty';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const REFERRER: RewardTerms = {
  creditMinor: '1000',
  coupon: { promotionId: id(91), amountMinor: '500', days: 60 },
  points: 500,
};
const REFEREE: RewardTerms = { creditMinor: '1000', coupon: null, points: null };
const TERMS: Terms = {
  id: id(1),
  version: 3,
  currency: 'AUD',
  publishedAt: '2026-10-20T02:00:00Z',
  enabled: true,
  testMode: ruling,
  minFirstOrderMinor: '3000',
  qualifyWithinDays: 30,
  maxRewardedPerReferrer: 10,
  monthlyBudgetMinor: '50000',
  referrer: REFERRER,
  referee: REFEREE,
};
const PROGRAM: Program = {
  current: scenario === 'first' ? null : TERMS,
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  limits: { maxRewardMinor: '2000', maxRewardedPerReferrer: 10, qualifyWithinDays: 30 },
  testModeOnly: ruling,
  usedInMonthMinor: '12500',
};
const COST: CostCheck = {
  fields: [],
  taxRulingPending: false,
  cost: {
    lines: [
      { kind: 'REFERRER_CREDIT', amountMinor: '1000' },
      { kind: 'REFERRER_COUPON', amountMinor: '500' },
      { kind: 'REFERRER_POINTS', amountMinor: '500' },
      { kind: 'REFEREE_CREDIT', amountMinor: '1000' },
      { kind: 'FIRST_ORDER_DISCOUNT', amountMinor: '1000' },
    ],
    totalMinor: '4000',
    friendsAMonth: 16,
    payback: { orderMinor: '6000', keptMinor: '603', orders: 6 },
  },
  usedInMonthMinor: '12500',
  couponEndsSoon: ['referrer'],
};
const row = (n: number, patch: Partial<ReferralRow>): ReferralRow => ({
  id: `0190a000-0000-7000-8000-a${String(n * 7919 + 40961).padStart(11, '0')}`,
  status: 'PENDING',
  joinedAt: '2026-10-22T02:00:00Z',
  expiresAt: '2026-11-21T02:00:00Z',
  people: viewer
    ? null
    : {
        referrerAccountId: `0190a000-0000-7000-8000-b${String(n * 7919 + 40961).padStart(11, '0')}`,
        refereeAccountId: `0190a000-0000-7000-8000-c${String(n * 7919 + 40961).padStart(11, '0')}`,
      },
  orderId: `0190a000-0000-7000-8000-d${String(n * 7919 + 40961).padStart(11, '0')}`,
  heldAt: null,
  dueAt: null,
  holdReasons: [],
  releaseRequestedAt: null,
  lastCheck: null,
  rejectReason: null,
  decidedAt: null,
  decidedByPerson: false,
  reopened: null,
  costMinor: null,
  terms: {
    version: 3,
    testMode: false,
    minFirstOrderMinor: '3000',
    referrer: REFERRER,
    referee: REFEREE,
  },
  ...patch,
});
const HELD: readonly ReferralRow[] = [
  row(1, {
    status: 'HELD',
    heldAt: '2026-10-24T02:00:00Z',
    holdReasons: ['SAME_ADDRESS', 'CARD_UNKNOWN'],
    lastCheck: { at: '2026-10-27T02:00:00Z', findings: ['SAME_ADDRESS'] },
    costMinor: '2500',
  }),
  row(2, {
    status: 'HELD',
    heldAt: '2026-10-26T02:00:00Z',
    holdReasons: ['BUDGET_USED'],
    costMinor: '2500',
  }),
  row(3, {
    status: 'HELD',
    heldAt: '2026-10-27T02:00:00Z',
    holdReasons: ['PHONE_UNKNOWN'],
    releaseRequestedAt: new Date().toISOString(),
    costMinor: '2500',
  }),
];
const ALL: readonly ReferralRow[] = [
  HELD[0]!,
  row(4, { orderId: null }),
  row(8, { status: 'WAITING', dueAt: '2026-11-03T02:00:00Z' }),
  row(5, {
    status: 'QUALIFIED',
    decidedAt: '2026-10-25T02:00:00Z',
    costMinor: '2500',
  }),
  row(6, {
    status: 'REJECTED',
    rejectReason: 'SAME_PAYMENT',
    decidedAt: '2026-10-25T02:00:00Z',
    decidedByPerson: true,
  }),
  row(7, { status: 'EXPIRED', orderId: null, terms: null }),
];
const REFUSED = row(6, {
  status: 'REJECTED',
  rejectReason: 'SAME_PAYMENT',
  decidedAt: '2026-10-25T02:00:00Z',
});
const REOPENED = row(9, {
  status: 'HELD',
  heldAt: '2026-10-28T02:00:00Z',
  holdReasons: ['REOPENED'],
  lastCheck: { at: '2026-10-28T02:01:00Z', findings: ['SAME_CARD'] },
  reopened: {
    at: '2026-10-28T02:00:00Z',
    from: 'SAME_PAYMENT',
    reason: 'SHARED_CARD',
    ticketRef: 'SUP-1042',
  },
});
const PROBLEMS: CostCheck = {
  ...COST,
  cost: null,
  couponEndsSoon: [],
  fields: [{ path: 'referrer.coupon.promotionId', code: 'used-up' }],
};
const items = empty
  ? []
  : scenario === 'refused'
    ? [REFUSED]
    : scenario === 'reopened'
      ? [REOPENED]
      : scenario === 'review'
        ? HELD
        : ALL;
const ANSWERS: Readonly<Record<string, unknown>> = {
  'promotions/admin/referral-program/preview': scenario === 'problems' ? PROBLEMS : COST,
  'promotions/admin/referral-program/options': {
    currency: 'AUD',
    timeZone: 'Australia/Brisbane',
    testModeOnly: ruling,
    promotions: [
      {
        id: id(91),
        name: 'Thanks for inviting',
        reward: { kind: 'FIXED', bps: null, amountMinor: '500' },
        currency: 'AUD',
        endsAt: '2030-11-30T13:59:00Z',
        testMode: ruling,
      },
    ],
  },
  'promotions/admin/referral-program/versions': {
    items: [
      { ...TERMS, publishedByName: 'Maryam Hosseini' },
      {
        ...TERMS,
        id: id(2),
        version: 2,
        enabled: false,
        testMode: true,
        referrer: REFEREE,
        publishedByName: null,
      },
    ],
    next: 1,
  },
  'promotions/admin/referrals': {
    items,
    total: items.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
  },
  'promotions/admin/referrals/counts': {
    counts: empty ? {} : { all: 5, waiting: 1, review: 3, rewarded: 1, refused: 1, expired: 1 },
  },
  'lists/admin/saved-filters': { items: [] },
};
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  return Promise.resolve(
    new Response(JSON.stringify(ANSWERS[path] ?? {}), {
      headers: { 'content-type': 'application/json' },
    }),
  );
};
const TAB: Readonly<Record<string, ReferralTab>> = {
  referrals: 'referrals',
  empty: 'referrals',
  review: 'review',
  refused: 'referrals',
  reopened: 'review',
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-7xl p-4">
      <ReferralsView
        initialTab={TAB[scenario] ?? 'rewards'}
        program={PROGRAM}
        gates={{ publisher: !viewer, decider: !viewer, customers: !viewer, orders: !viewer }}
        customer={null}
        csrfToken="tok"
        paging="pages"
        accountId="a"
        marketId="AU"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);

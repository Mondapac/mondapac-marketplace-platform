import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { SellerReferralView } from '../../src/seller-referral/seller-referral-view.tsx';
import type {
  SellerCostCheck,
  SellerProgram,
  SellerReferralRow,
  SellerReferralTab,
  SellerTerms,
} from '../../src/seller-referral/types.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'rewards';
const id = (n: number) => `0190a000-0000-7000-8000-a${String(n * 7919 + 40961).padStart(11, '0')}`;
const TERMS: SellerTerms = {
  version: 3,
  currency: 'AUD',
  publishedAt: '2026-10-20T02:00:00Z',
  open: true,
  goalMinor: '100000',
  goalDays: 90,
  yearlyLimit: 10,
  referrer: { rate: { rateBps: 1000, months: 3, capMinor: '7500' }, amount: null },
  shop: { rate: { rateBps: 1000, months: 3, capMinor: '5000' }, amount: null },
  shopRateStart: 'GOAL',
};
const PROGRAM: SellerProgram = {
  currency: 'AUD',
  enabled: scenario !== 'off',
  rewardsAllowed: scenario !== 'ruling' && scenario !== 'off',
  maxRateBps: 1500,
  versions:
    scenario === 'first'
      ? []
      : [
          TERMS,
          {
            ...TERMS,
            version: 2,
            open: false,
            publishedAt: '2026-10-02T02:00:00Z',
            referrer: { rate: null, amount: { amountMinor: '5000', months: 12 } },
          },
        ],
};
const COST: SellerCostCheck = {
  currency: 'AUD',
  lines: [
    { part: 'REFERRER_RATE', mostMinor: '7500' },
    { part: 'SHOP_RATE', mostMinor: '5000' },
  ],
  totalMinor: '12500',
  leftMinor: '11596',
  findings: ['MORE_THAN_LEFT'],
};
const row = (n: number, patch: Partial<SellerReferralRow>): SellerReferralRow => ({
  id: id(n),
  sellerId: id(n + 100),
  referringSellerId: id(200),
  shopName: 'Green Valley Butcher',
  referringShopName: 'Sunnybank Spice House',
  status: 'RUNNING',
  joinedAt: '2026-10-01T02:00:00Z',
  approvedAt: '2026-10-05T02:00:00Z',
  goalEndsAt: '2027-01-03T02:00:00Z',
  countedMinor: '42050',
  countedAt: new Date().toISOString(),
  goalReachedAt: null,
  holdReasons: [],
  rejectReason: null,
  referrerRewarded: false,
  rewardState: 'NONE',
  earlyRateAt: null,
  decidedAt: null,
  decidedByAccountId: null,
  version: 2,
  terms: TERMS,
  ...patch,
});
const HELD: readonly SellerReferralRow[] = [
  row(1, {
    status: 'HELD',
    countedMinor: '104500',
    goalReachedAt: '2026-10-24T02:00:00Z',
    holdReasons: ['OWNER_MAYBE_SAME', 'BANK_ACCOUNT_CHANGED'],
  }),
  row(2, {
    status: 'HELD',
    shopName: 'Moorooka Bakery',
    countedMinor: '131000',
    goalReachedAt: '2026-10-26T02:00:00Z',
    holdReasons: ['SHOP_NOT_SELLING'],
  }),
];
const ALL: readonly SellerReferralRow[] = [
  HELD[0]!,
  row(3, {
    status: 'JOINED',
    shopName: null,
    approvedAt: null,
    goalEndsAt: null,
    countedMinor: '0',
    countedAt: null,
  }),
  row(4, { shopName: 'Inala Fresh Fish' }),
  row(5, {
    status: 'REACHED',
    shopName: 'Woodridge Sweets and Cakes',
    countedMinor: '150000',
    goalReachedAt: '2026-10-22T02:00:00Z',
    decidedAt: '2026-10-22T02:00:00Z',
    rewardState: 'GIVEN',
  }),
  row(6, { status: 'EXPIRED', shopName: 'Logan Dates', countedMinor: '20000' }),
  row(7, {
    status: 'REJECTED',
    shopName: 'Spice House Two',
    countedMinor: '100000',
    rejectReason: 'SAME_BUSINESS',
    decidedAt: '2026-10-25T02:00:00Z',
  }),
];
const items = scenario === 'empty' ? [] : scenario === 'review' ? HELD : ALL;
const ANSWERS: Readonly<Record<string, unknown>> = {
  'marketing/admin/seller-referral-terms/preview': COST,
  'marketing/admin/seller-referral-list': {
    items,
    total: items.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
    searchCapped: scenario === 'capped',
  },
  'marketing/admin/seller-referral-list/counts': {
    counts:
      scenario === 'empty'
        ? {}
        : { all: 7, waiting: 1, running: 1, review: 2, reached: 1, expired: 1, rejected: 1 },
  },
  'lists/admin/saved-filters': { items: [] },
  ...Object.fromEntries(
    [...HELD, ...ALL].map((one) => [`marketing/admin/seller-referrals/${one.id}`, one]),
  ),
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
const TAB: Readonly<Record<string, SellerReferralTab>> = {
  referrals: 'referrals',
  empty: 'referrals',
  capped: 'referrals',
  review: 'review',
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-7xl p-4">
      <SellerReferralView
        initialTab={TAB[scenario] ?? 'rewards'}
        program={PROGRAM}
        manager={scenario !== 'viewer'}
        canOpenSellers={scenario !== 'viewer'}
        shop={null}
        csrfToken="tok"
        paging="pages"
        accountId="a"
        marketId="AU"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);

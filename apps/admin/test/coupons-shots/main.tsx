import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CouponsView } from '../../src/coupons/coupons-view.tsx';
import { CustomerCouponsCard } from '../../src/coupons/customer-coupons-card.tsx';
import type { Coupon, CouponRow, PendingApology, PendingGift } from '../../src/coupons/types.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'list';
const viewer = scenario === 'viewer';
const ruling = scenario === 'ruling';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const fixed = (amountMinor: string) => ({ kind: 'FIXED' as const, bps: null, amountMinor });
const percent = (bps: number) => ({ kind: 'PERCENT' as const, bps, amountMinor: null });

const row = (n: number, patch: Partial<CouponRow>): CouponRow => ({
  id: id(n),
  kind: 'CODE',
  promotionId: id(n + 100),
  name: '',
  code: null,
  status: 'ACTIVE',
  testMode: ruling,
  reward: percent(1500),
  currency: 'AUD',
  uses: 0,
  maxUses: null,
  codes: null,
  groupId: null,
  personal: null,
  endsAt: '2026-11-30T13:59:00Z',
  createdAt: '2026-10-28T02:00:00Z',
  costMinor: viewer ? null : '0',
  ...patch,
});
const owned = (source: 'GIFT' | 'APOLOGY', state: 'ready' | 'used') => ({
  kind: 'PERSONAL' as const,
  maxUses: 1,
  uses: state === 'used' ? 1 : 0,
  personal: {
    customerAccountId: viewer ? null : id(700),
    source,
    state,
    apologyReason: source === 'APOLOGY' ? ('LATE_DELIVERY' as const) : null,
  },
});
const cost = (minor: string) => ({ costMinor: viewer ? null : minor });
const ROWS: readonly CouponRow[] = [
  row(1, { name: 'Spring sale', code: 'SPRING15', uses: 312, maxUses: 1000, ...cost('168000') }),
  row(2, {
    kind: 'CODES',
    name: 'Family card',
    reward: fixed('1000'),
    uses: 186,
    maxUses: 1000,
    codes: { codes: 200, minUsesPerCode: 5, maxUsesPerCode: 5 },
    ...cost('186000'),
  }),
  row(3, {
    kind: 'GROUP',
    name: 'Staff discount',
    code: 'STAFF10',
    reward: percent(1000),
    uses: 41,
    groupId: id(600),
    endsAt: null,
    ...cost('20500'),
  }),
  row(4, { name: 'Sorry from Mondapac', reward: fixed('1500'), ...owned('APOLOGY', 'ready') }),
  row(5, {
    name: 'Welcome back',
    status: 'USED_UP',
    reward: fixed('1000'),
    ...owned('GIFT', 'used'),
    ...cost('1000'),
  }),
  row(6, { name: 'Winter soup week', code: 'SOUP', status: 'EXPIRED', uses: 87, ...cost('43500') }),
];
const PENDING: readonly PendingApology[] = [
  {
    id: id(801),
    overLimit: 'ORDER',
    customerAccountId: id(700),
    orderId: id(901),
    amountMinor: '3500',
    currency: 'AUD',
    reason: 'WRONG_ITEM',
    note: 'Two of the three boxes were for another customer.',
    requestedAt: '2026-10-28T02:00:00Z',
    promotionName: 'Sorry from Mondapac',
    requestedByName: 'Maryam Hosseini',
    isOwnRequest: false,
  },
  {
    id: id(802),
    overLimit: 'MONTH',
    customerAccountId: id(701),
    orderId: id(902),
    amountMinor: '1500',
    currency: 'AUD',
    reason: 'LATE_DELIVERY',
    note: null,
    requestedAt: '2026-10-28T04:30:00Z',
    promotionName: 'Sorry from Mondapac',
    requestedByName: 'You',
    isOwnRequest: true,
  },
];
const PENDING_GIFTS: readonly PendingGift[] = [
  {
    id: id(811),
    overLimit: 'CUSTOMER',
    customerAccountId: id(700),
    valueMinor: '3000',
    maxUses: 3,
    endsAt: '2026-11-15T13:59:00Z',
    currency: 'AUD',
    note: 'Winner of the spring draw on Instagram.',
    requestedAt: '2026-10-28T03:00:00Z',
    promotionName: 'Welcome back',
    requestedByName: 'Maryam Hosseini',
    isOwnRequest: false,
  },
];
const coupon = (n: number, patch: Partial<Coupon>): Coupon => ({
  id: id(n),
  customerAccountId: id(700),
  promotionId: id(104),
  promotionName: 'Sorry from Mondapac',
  source: 'APOLOGY',
  state: 'ready',
  reward: fixed('1500'),
  currency: 'AUD',
  maxUses: 1,
  uses: 0,
  endsAt: '2026-11-30T13:59:00Z',
  testMode: false,
  grantedAt: '2026-10-28T02:00:00Z',
  ...patch,
});
const OPTIONS = {
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  testModeOnly: ruling,
  promotions: [
    {
      id: id(104),
      name: 'Sorry from Mondapac',
      reward: fixed('5000'),
      perUseMinor: '5000',
      currency: 'AUD',
      endsAt: '2030-11-30T13:59:00Z',
      testMode: ruling,
    },
  ],
};
const empty = scenario === 'empty';
const ANSWERS: Readonly<Record<string, unknown>> = {
  'promotions/admin/coupons/list': {
    items: empty ? [] : ROWS,
    total: empty ? 0 : ROWS.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
  },
  'promotions/admin/coupons/list/counts': {
    counts: empty ? {} : { all: 6, active: 4, 'used-up': 1, expired: 1 },
    testModeOnly: ruling,
  },
  'promotions/admin/apology-coupons/pending': {
    items: scenario === 'list' ? PENDING : [],
    total: scenario === 'list' ? PENDING.length : 0,
  },
  'promotions/admin/gift-coupons/pending': {
    items: scenario === 'list' ? PENDING_GIFTS : [],
    total: scenario === 'list' ? PENDING_GIFTS.length : 0,
  },
  'promotions/admin/coupon-options': {
    ...OPTIONS,
    perCustomerMonthlyMinor: '2000',
    monthlyMinor: '20000',
    usedInMonthMinor: '6500',
  },
  'promotions/admin/apology-coupons/options': {
    ...OPTIONS,
    perOrderMinor: '2000',
    monthlyMinor: '20000',
    usedInMonthMinor: '6500',
  },
  [`promotions/admin/customers/${id(700)}/coupons`]: {
    items: [
      coupon(1, {}),
      coupon(2, { promotionName: 'Welcome back', source: 'GIFT', reward: fixed('1000') }),
      coupon(3, { state: 'used', uses: 1 }),
      coupon(4, { state: 'cancelled' }),
      coupon(5, { state: 'ended', endsAt: null }),
      coupon(6, { state: 'ended' }),
    ],
    next: null,
  },
  'customers/admin/groups': { items: [{ groupId: id(600), name: 'Staff' }] },
  'customers/admin/list': {
    items: [
      { accountId: id(700), email: 'amina@example.test', displayName: 'Amina Yusuf' },
      { accountId: id(701), email: 'omar@example.test', displayName: null },
    ],
  },
  'ordering/admin/orders': {
    orders: [
      {
        orderId: id(901),
        reference: 'MP-7K3D-9QXA',
        createdAt: '2026-10-26T02:00:00Z',
        total: { amount: '8450', currency: 'AUD' },
      },
    ],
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

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-7xl p-4">
      {scenario === 'customer' ? (
        <CustomerCouponsCard
          accountId={id(700)}
          name="Amina Yusuf"
          gives={['gift', 'apology']}
          manager
          csrfToken="tok"
          zone="Australia/Brisbane"
          onChanged={() => undefined}
        />
      ) : (
        <CouponsView
          title="Coupons"
          gates={{
            manager: !viewer,
            gives: viewer ? [] : ['gift', 'apology'],
            approves: viewer ? [] : ['gift', 'apology'],
            customers: !viewer,
            orders: !viewer,
          }}
          customer={null}
          csrfToken="tok"
          paging="pages"
          accountId="a"
          marketId="AU"
          zone="Australia/Brisbane"
        />
      )}
    </main>
  </NextIntlClientProvider>,
);

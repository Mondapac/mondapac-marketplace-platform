import { PageHeader, prefsKey } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CustomersList } from '../../src/customers/customers-list.tsx';
import { PointsMemberPage } from '../../src/points-program/members/member-view.tsx';
import { PointsMembersList } from '../../src/points-program/members/members-list.tsx';
import { PointsSections } from '../../src/points-program/points-sections.tsx';
import { PointsReport } from '../../src/points-program/report/report-view.tsx';
import type { Limit } from '../../src/limits/types.ts';
import { PointsView } from '../../src/points-program/points-view.tsx';
import type { PointsMember, PointsMemberView } from '../../src/points-program/members/types.ts';
import type { PointsLiability } from '../../src/points-program/report/types.ts';
import type {
  PointsProgram,
  ProgramLoss,
  ProgramPreview,
  ProgramVersion,
  Reward,
} from '../../src/points-program/types.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'earning';
const first = scenario.startsWith('first');
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [BRONZE, SILVER, GOLD] = [id(1), id(2), id(3)];
const reward = (n: number, points: number, rest: Partial<Reward>): Reward => ({
  id: id(n),
  kind: 'COUPON',
  on: true,
  points,
  perMonth: null,
  perYear: null,
  ...rest,
});
const REWARDS: readonly Reward[] = [
  reward(11, 500, { amountMinor: '500', minSpendMinor: '4000', days: 30, perMonth: 2 }),
  reward(12, 1200, { kind: 'FREE_DELIVERY', minSpendMinor: '0', days: 30 }),
  reward(13, 600, { kind: 'STORE_CREDIT', amountMinor: '500' }),
  reward(14, 500, { kind: 'PLAN', planId: SILVER, months: 1, freeDeliveriesPerMonth: null }),
  reward(15, 1000, {
    kind: 'PLAN',
    planId: GOLD,
    months: 1,
    freeDeliveriesPerMonth: 1,
    perYear: 2,
    on: false,
  }),
];
const DEARER = REWARDS.map((one) => (one.id === id(11) ? { ...one, points: 600 } : one));
const VERSION: ProgramVersion = {
  version: 3,
  currency: 'AUD',
  worse: false,
  startsAt: '2026-12-01T02:00:00Z',
  publishedAt: '2026-12-01T02:00:00Z',
  cancelledAt: null,
  rates: [
    { fromMinor: '0', on: true, base: 100, plans: { [BRONZE]: 100, [SILVER]: 150, [GOLD]: 200 } },
    { fromMinor: '15000', on: false, base: 125, plans: { [SILVER]: 175, [GOLD]: 225 } },
  ],
  rewards: REWARDS,
  expiryMonths: 12,
  activities: first
    ? null
    : {
        ways: [
          { kind: 'FIRST_ORDER', on: true, points: 100, perMonth: null, shops: null },
          { kind: 'ACCOUNT_COMPLETE', on: true, points: 50, perMonth: null, shops: null },
          { kind: 'SHOPS_IN_MONTH', on: true, points: 100, perMonth: null, shops: 3 },
          { kind: 'NEW_SHOP', on: true, points: 30, perMonth: 3, shops: null },
          { kind: 'NEW_CATEGORY', on: false, points: 20, perMonth: 2, shops: null },
        ],
        monthCap: 200,
        monthBudget: 500_000,
      },
};
const LOSSES: readonly ProgramLoss[] = [
  { kind: 'RATE', planId: GOLD, fromMinor: '0', before: 200, after: 150 },
  { kind: 'REWARD', rewardId: id(11), change: 'DEARER' },
  { kind: 'LIFE', before: 12, after: 9 },
];
const WAITING: PointsProgram['scheduled'] = {
  ...VERSION,
  version: 4,
  worse: true,
  startsAt: '2027-02-25T14:00:00Z',
  rates: VERSION.rates.map((row) => ({ ...row, plans: { ...row.plans, [GOLD]: 150 } })),
  rewards: DEARER,
  expiryMonths: 9,
  losses: LOSSES,
};
const PROGRAM: PointsProgram = {
  current: first ? null : VERSION,
  scheduled: scenario === 'scheduled' ? WAITING : null,
  lastVersion: first ? 0 : 3,
  name: first ? null : { version: 1, name: 'Mondapoint' },
  plans: [
    { id: BRONZE, name: 'Bronze', programName: 'Mondapac Club', published: true },
    { id: SILVER, name: 'Silver', programName: 'Mondapac Club', published: true },
    { id: GOLD, name: 'Gold', programName: 'Mondapac Club', published: true },
  ],
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  limits: {
    maxRewardMinor: '2000',
    maxReturnBps: 1000,
    minDeliveryPoints: 300,
    minPlanMonthPoints: 300,
    lossNoticeOn: scenario !== 'refused',
  },
  earliestWorseStart: '2027-02-26',
  noticeDays: 60,
  activitiesGiven: first ? 0 : 128_450,
  enabled: false,
  taxConfirmed: scenario === 'viewer',
};
const PREVIEW: ProgramPreview = {
  fields: [],
  losses: scenario === 'worse' || scenario === 'refused' ? LOSSES.slice(0, 1) : [],
  activityLosses: scenario === 'smaller' ? [{ kind: 'SHOPS_IN_MONTH', change: 'LESS' }] : [],
  unchanged: false,
  earliestStart:
    scenario === 'worse' || scenario === 'refused'
      ? '2027-02-26'
      : scenario === 'smaller'
        ? '2027-01-01'
        : null,
  cost: first
    ? null
    : {
        rows: [
          {
            fromMinor: '0',
            baseMinor: '100',
            plans: { [BRONZE]: '100', [SILVER]: '150', [GOLD]: '200' },
          },
        ],
        lowBps: 100,
        highBps: 200,
        activitiesMinor: '500000',
      },
  month: first ? null : { salesMinor: '1845000', lowMinor: '18450', highMinor: '36900' },
};
// --- members and report (PR 6.6) ---------------------------------------------------------------
const KEYS = [
  'loyalty.program.view',
  'loyalty.member.view',
  'loyalty.member.export',
  'loyalty.points.correct',
  'customers.customers.view',
  'customers.customers.export',
  'memberships.member.view',
  'wallet.credit.view',
];
const NAMES = ['Sara Ahmadi', 'Omar Haddad', 'Aisha Rahman', 'Yusuf Khan', 'Layla Hassan'];
const member = (n: number): PointsMember => ({
  accountId: id(100 + n),
  name: n === 5 ? null : (NAMES[n] ?? null),
  email: n === 5 ? null : `${NAMES[n]?.split(' ')[0]?.toLowerCase()}@example.test`,
  available: ['12450', '1250', '640', '80', '-120', '0'][n] ?? '0',
  pending: ['310', '40', '0', '1200', '0', '0'][n] ?? '0',
  joinedAt: `2026-1${n % 2}-0${n + 1}T02:00:00Z`,
  closedAt: n === 5 ? '2026-12-12T02:00:00Z' : null,
  lastChange: {
    kind: (['FINAL', 'SPEND', 'CORRECTION', 'PENDING', 'REVERSAL', 'FINAL'] as const)[n] ?? 'FINAL',
    at: `2026-12-2${n}T03:20:00Z`,
  },
  actions: n === 5 ? ['view'] : ['view', 'correct'],
});
const MEMBERS = [0, 1, 2, 3, 4, 5].map(member);
const change = { orderId: null, activity: null, reward: null, correction: null };
const MEMBER: PointsMemberView = {
  member: member(1),
  worthMinor: '1041',
  currency: 'AUD',
  open: scenario !== 'member-off',
  names: 'shown',
  entries: [
    {
      ...change,
      seq: '6',
      kind: 'CORRECTION',
      at: '2026-12-24T03:20:00Z',
      availableDelta: '150',
      pendingDelta: '0',
      availableAfter: '1250',
      pendingAfter: '40',
      correction: {
        id: id(60),
        points: 150,
        reason: 'SERVICE_PROBLEM',
        note: null,
        byName: 'Maryam Hosseini',
        systemRequestId: id(61),
      },
    },
    {
      ...change,
      seq: '5',
      kind: 'SPEND',
      at: '2026-12-22T03:20:00Z',
      availableDelta: '-500',
      pendingDelta: '0',
      availableAfter: '1100',
      pendingAfter: '40',
      reward: 'COUPON',
    },
    {
      ...change,
      seq: '4',
      kind: 'PENDING',
      at: '2026-12-21T03:20:00Z',
      availableDelta: '0',
      pendingDelta: '40',
      availableAfter: '1600',
      pendingAfter: '40',
      orderId: id(7),
    },
    {
      ...change,
      seq: '3',
      kind: 'FINAL',
      at: '2026-12-20T03:20:00Z',
      availableDelta: '30',
      pendingDelta: '-30',
      availableAfter: '1600',
      pendingAfter: '0',
      activity: 'NEW_SHOP',
      orderId: id(6),
    },
  ],
  next: '3',
  limits: {
    maxPoints: 50_000,
    buyerMonth: { limit: 2_000, used: 1_500 },
    staffMonth: { limit: 20_000, used: 3_200 },
  },
};
const moved = {
  used: '8400',
  takenBack: '620',
  ended: '0',
  correctedUp: '450',
  correctedDown: '90',
};
const REPORT: PointsLiability = {
  open: scenario !== 'report-new',
  currency: 'AUD',
  owed: '1260400',
  owedMinor: scenario === 'report-new' ? null : '1050333',
  usable: '1259800',
  held: '600',
  pending: '84200',
  pendingMinor: scenario === 'report-new' ? null : '70166',
  short: '-1240',
  alert:
    scenario === 'report-new'
      ? { version: 0, levelMinor: null }
      : { version: 2, levelMinor: '1000000' },
  passed: scenario === 'report-new' ? null : true,
  months: [
    { month: '2026-12-01', given: '42800', ...moved },
    { month: '2026-11-01', given: '39100', ...moved, used: '6100' },
  ],
  at: '2026-12-26T03:20:00Z',
};
const CUSTOMERS = {
  items: MEMBERS.slice(0, 5).map((one, n) => ({
    accountId: one.accountId,
    email: one.email,
    displayName: one.name,
    status: n === 3 ? 'disabled' : 'active',
    emailVerified: true,
    signedUpAt: one.joinedAt,
    lastOrderAt: one.lastChange?.at,
    orderCount: 12 - n,
    spentMinor: String(1_245_050 - n * 100_000),
    currency: 'AUD',
    refundCount: 0,
    clubs: [{ programId: id(1), plan: { id: GOLD, name: 'Gold' }, paused: n === 2 }],
    creditMinor: '1250',
    points: { available: one.available, pending: one.pending },
  })),
  counts: {
    all: 5,
    new: 1,
    active: 4,
    inactive: 0,
    'never-ordered': 0,
    disabled: 1,
    'pending-deletion': 0,
  },
  paging: { total: 5, page: 1, pageSize: 25, maxRows: 10_000 },
  nextCursor: null,
  club: {
    state: 'shown',
    programs: [{ id: id(1), name: 'Club', status: 'on', plans: [{ id: GOLD, name: 'Gold' }] }],
  },
  credit: { state: 'shown', currency: 'AUD' },
  points: { state: 'shown' },
};
const ANSWERS: Record<string, unknown> = {
  'loyalty/admin/program/preview': PREVIEW,
  'loyalty/admin/program': PROGRAM,
  'loyalty/admin/members': {
    items: scenario === 'members-empty' ? [] : MEMBERS,
    page: 1,
    pageSize: 25,
    total: scenario === 'members-empty' ? 0 : 6,
    hasNext: false,
    counts: { all: 6, usable: 4, waiting: 3, short: 1, closed: 1 },
    open: scenario !== 'members-empty',
    searchCapped: false,
    names: 'shown',
  },
  'lists/admin/saved-filters': {
    items: [],
    canShare: true,
    limits: { perOwner: 20, shared: 20 },
  },
  'customers/admin/list': CUSTOMERS,
  'customers/admin/saved-filters': {
    items: [],
    canShare: true,
    limits: { perOwner: 20, shared: 20 },
  },
  'loyalty/admin/program/versions': {
    items: [
      { ...VERSION, publishedByName: 'Maryam Hosseini' },
      {
        ...VERSION,
        version: 2,
        worse: true,
        cancelledAt: '2026-11-20T02:00:00Z',
        publishedByName: null,
      },
    ],
    next: 1,
  },
};
const limit = (
  setting: string,
  unit: Limit['unit'],
  amount: string,
  over: Partial<Limit> = {},
) => ({
  setting,
  unit,
  amount,
  min: '100',
  max: '200000',
  waits: setting.startsWith('min') ? ('lower' as const) : ('raise' as const),
  secondAdmin: setting.startsWith('correction'),
  since: null,
  followsId: null,
  pending: null,
  ...over,
});
const waits = (startsAt: string | null, amount: string) => ({
  id: id(95),
  amount,
  reason: 'More room for the summer campaign.',
  requestedAt: '2026-12-27T01:00:00Z',
  requestedBy: 'Sara Karimi',
  approvedBy: null,
  startsAt,
  cancellable: true,
  blockedBy: null,
});
ANSWERS['loyalty/admin/limits'] = {
  currency: 'AUD',
  limits: [
    limit('max-reward', 'money', '2000', { pending: waits('2026-12-30T01:00:00Z', '3000') }),
    limit('max-return', 'bps', '1000'),
    limit('min-delivery-points', 'points', '300', { since: '2026-12-26T01:00:00Z' }),
    limit('min-plan-month-points', 'points', '300'),
    limit('correction-buyer-month', 'points', '2000'),
    limit('correction-staff-month', 'points', '20000', { pending: waits(null, '30000') }),
    limit('correction-max', 'points', '50000'),
  ],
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

const zone = 'Australia/Brisbane';
function Screen() {
  if (scenario.startsWith('members') || scenario === 'customers') {
    const props = {
      paging: 'pages' as const,
      accountId: id(90),
      marketId: 'AU',
      zone,
      permissionKeys: KEYS,
      csrfToken: 'tok',
    };
    if (scenario === 'customers') return <CustomersList {...props} />;
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Points program" />
        <PointsSections active="members" permissionKeys={KEYS} />
        <PointsMembersList {...props} />
      </div>
    );
  }
  if (scenario.startsWith('member'))
    return (
      <PointsMemberPage
        initial={MEMBER}
        mayOpen={{ customer: true, order: true }}
        zone={zone}
        csrfToken="tok"
      />
    );
  if (scenario.startsWith('report'))
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Points program" />
        <PointsSections active="report" permissionKeys={KEYS} />
        <PointsReport initial={REPORT} publisher zone={zone} csrfToken="tok" />
      </div>
    );
  return (
    <PointsView
      initialTab={scenario.endsWith('rewards') ? 'rewards' : 'earning'}
      initial={PROGRAM}
      liability={REPORT}
      permissionKeys={KEYS}
      publisher={scenario !== 'viewer'}
      csrfToken="tok"
      zone={zone}
      shopPrice={{
        version: 1,
        pricePer100Minor: '70',
        currency: 'AUD',
        open: false,
        maxPricePer100Minor: '1000',
        worthPer100Minor: '83',
      }}
    />
  );
}

if (scenario === 'customers')
  window.localStorage.setItem(
    prefsKey('admin', 'AU', id(90), 'customers-columns'),
    JSON.stringify([
      'status',
      'joined',
      'orders',
      'spent',
      'last-order',
      'club',
      'credit',
      'points',
    ]),
  );
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={zone}>
    <main className="mx-auto max-w-7xl p-4">
      <Screen />
    </main>
  </NextIntlClientProvider>,
);

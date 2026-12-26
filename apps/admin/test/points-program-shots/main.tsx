import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PointsView } from '../../src/points-program/points-view.tsx';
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
const ANSWERS: Readonly<Record<string, unknown>> = {
  'loyalty/admin/program/preview': PREVIEW,
  'loyalty/admin/program': PROGRAM,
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
      <PointsView
        initialTab={scenario.endsWith('rewards') ? 'rewards' : 'earning'}
        initial={PROGRAM}
        publisher={scenario !== 'viewer'}
        csrfToken="tok"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);

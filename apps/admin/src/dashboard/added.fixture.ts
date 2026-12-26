import type { AheadItem, DashboardAhead, DashboardNow, TodayWindow } from './added-types.ts';
import type { KpiDelta } from './kpi-types.ts';

const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const up = (value: number): KpiDelta => ({ value, direction: 'up', state: 'ok' });
const down = (value: number): KpiDelta => ({ value, direction: 'down', state: 'ok' });
const NA: KpiDelta = { value: 0, direction: 'flat', state: 'na' };
/** Monday 23 November 2026, 1:00 pm in Brisbane. */
const WINDOW: TodayWindow = {
  timezone: 'Australia/Brisbane',
  day: '2026-11-23',
  until: '2026-11-23T03:00:00Z',
  comparedDay: '2026-11-16',
  comparedUntil: '2026-11-16T03:00:00Z',
};

/** Full answers of the two reads of the added cards, for the specs and the pictures. */
export const DASHBOARD_NOW = {
  generatedAt: '2026-11-23T03:00:00Z',
  todaySales: {
    status: 'ok',
    window: WINDOW,
    sales: { value: aud('648020'), previous: aud('597804'), change: up(840), naReason: null },
  },
  todayOrders: {
    status: 'ok',
    window: WINDOW,
    orders: { value: 92, previous: 87, change: up(575), naReason: null },
    firstTimeBuyers: { value: 21, previous: 24, change: down(-1250), naReason: null },
  },
  ordersInProgress: {
    status: 'ok',
    countedAt: '2026-11-23T03:00:00Z',
    stages: [
      { stage: 'awaiting-acceptance', orders: 14 },
      { stage: 'to-prepare', orders: 62 },
      { stage: 'ready', orders: 27 },
      { stage: 'pickup-waiting', orders: 9 },
      { stage: 'shipped', orders: 1041 },
    ],
  },
} as const satisfies DashboardNow;

/** Early in the morning: too few orders on a side for a percentage. */
export const DASHBOARD_NOW_EARLY: DashboardNow = {
  ...DASHBOARD_NOW,
  todaySales: {
    status: 'ok',
    window: { ...WINDOW, until: '2026-11-22T20:10:00Z' },
    sales: {
      value: aud('31240'),
      previous: aud('19000'),
      change: NA,
      naReason: 'too-few-orders',
    },
  },
  todayOrders: {
    status: 'ok',
    window: { ...WINDOW, until: '2026-11-22T20:10:00Z' },
    orders: { value: 4, previous: 2, change: NA, naReason: 'too-few-orders' },
    firstTimeBuyers: { value: 1, previous: 0, change: NA, naReason: 'too-few-orders' },
  },
};

const CAMPAIGN = '01990000-0000-7000-8000-0000000000c1';
const PROMOTION = '01990000-0000-7000-8000-0000000000d1';

export const DASHBOARD_AHEAD = {
  generatedAt: '2026-11-23T03:00:00Z',
  moneyToSellers: {
    status: 'ok',
    onItsWay: { amount: aud('3190540'), payouts: 88 },
    nextRun: { at: '2026-11-23T20:00:00Z', day: '2026-11-24', shops: 136 },
    paid: { amount: aud('7421860'), payouts: 291 },
    paidSince: '2026-11-16T03:00:00Z',
  },
  nextDays: {
    status: 'ok',
    from: '2026-11-23',
    to: '2026-11-29',
    items: [
      {
        kind: 'campaign-email',
        at: '2026-11-23T07:00:00Z',
        day: '2026-11-23',
        name: 'Weekend specials',
        targetId: CAMPAIGN,
        count: null,
      },
      {
        // Ends at midnight: it stands under the day before.
        kind: 'coupon-ends',
        at: '2026-11-25T14:00:00Z',
        day: '2026-11-25',
        name: 'Spring welcome',
        targetId: PROMOTION,
        count: null,
      },
      {
        kind: 'campaign-email',
        at: '2026-11-26T01:30:00Z',
        day: '2026-11-26',
        name: 'Weekend specials',
        targetId: CAMPAIGN,
        count: null,
      },
      {
        kind: 'campaign-starts',
        at: '2026-11-26T14:00:00Z',
        day: '2026-11-27',
        name: 'Black Friday',
        targetId: CAMPAIGN,
        count: null,
      },
      {
        kind: 'certificates-end',
        at: '2026-11-29T14:00:00Z',
        day: '2026-11-29',
        name: null,
        targetId: null,
        count: 4,
      },
    ],
    more: 0,
    incomplete: false,
  },
} as const satisfies DashboardAhead;

const COMING_KEYS = [
  ['campaign-', 'marketing.campaign.view'],
  ['promotion-', 'promotions.promotion.view'],
  ['coupon-', 'promotions.promotion.view'],
  ['certificates-', 'certification.seller-certificate.view'],
] as const;
/** The items the API answers a session with these keys: each owner's behind its own key. */
export const comingFor = (
  permissionKeys: readonly string[],
  items: readonly AheadItem[] = DASHBOARD_AHEAD.nextDays.items,
): readonly AheadItem[] =>
  items.filter(({ kind }) =>
    COMING_KEYS.some(([start, key]) => kind.startsWith(start) && permissionKeys.includes(key)),
  );

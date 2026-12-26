// The two reads of the cards below the dashboard's figures: `now` (Today so far, Orders in progress)
// and `ahead` (Money to sellers, Next 7 days). Neither follows the period switch. The API sends a
// part only to a session with its key (null otherwise) and says `error` for one that failed.

import { VIEW_PERMISSION as CERTIFICATES_VIEW } from '../certificates/types.ts';
import { CAMPAIGNS_VIEW } from '../marketing/types.ts';
import { VIEW_PERMISSION as PAYOUTS_VIEW } from '../payouts/types.ts';
import { PROMOTIONS_VIEW } from '../promotions/types.ts';
import {
  KPI_MONEY_PERMISSION,
  KPI_ORDERS_PERMISSION,
  type KpiDelta,
  type KpiMoney,
} from './kpi-types.ts';

export const NOW_PATH = 'dashboard/admin/now';
export const AHEAD_PATH = 'dashboard/admin/ahead';

/** One part of an answer: null without its key, `error` when it could not be read. */
export type AddedPart<T> = ({ readonly status: 'ok' } & T) | { readonly status: 'error' } | null;

/** Today up to now, and the same weekday last week up to the same local time. */
export interface TodayWindow {
  /** The Market's zone: `until` is shown on this clock. */
  readonly timezone: string;
  readonly day: string;
  readonly until: string;
  readonly comparedDay: string;
  readonly comparedUntil: string;
}

export interface TodayFigure<V> {
  readonly value: V;
  readonly previous: V;
  readonly change: KpiDelta;
  /** Why there is no percentage. */
  readonly naReason: 'too-few-orders' | 'small-base' | null;
}

export interface DashboardNow {
  readonly generatedAt: string;
  readonly todaySales: AddedPart<{
    readonly window: TodayWindow;
    readonly sales: TodayFigure<KpiMoney>;
  }>;
  readonly todayOrders: AddedPart<{
    readonly window: TodayWindow;
    readonly orders: TodayFigure<number>;
    readonly firstTimeBuyers: TodayFigure<number>;
  }>;
  readonly ordersInProgress: AddedPart<{
    readonly countedAt: string;
    /** In the order of the work; `stage` is the tab of the Orders list. They overlap: no total. */
    readonly stages: readonly { readonly stage: string; readonly orders: number }[];
  }>;
}

interface PayoutSum {
  readonly amount: KpiMoney;
  readonly payouts: number;
}

export interface AheadItem {
  readonly kind: string;
  readonly at: string;
  /** The Market day it stands under: what ends at midnight stands under the day before. */
  readonly day: string;
  readonly name: string | null;
  readonly targetId: string | null;
  readonly count: number | null;
}

export interface DashboardAhead {
  readonly generatedAt: string;
  readonly moneyToSellers: AddedPart<{
    readonly onItsWay: PayoutSum;
    readonly nextRun: { readonly at: string; readonly day: string; readonly shops: number } | null;
    readonly paid: PayoutSum;
    readonly paidSince: string;
  }>;
  readonly nextDays: AddedPart<{
    readonly from: string;
    readonly to: string;
    /** Earliest first, seven at most; `more` counts the rest. */
    readonly items: readonly AheadItem[];
    readonly more: number;
    /** One of its owners could not be read: its items are missing. */
    readonly incomplete: boolean;
  }>;
}

/** Which of the added cards the session's keys open, as the API decides it. */
export function addedCards(permissionKeys: readonly string[]) {
  const keys = new Set(permissionKeys);
  return {
    today: keys.has(KPI_MONEY_PERMISSION) || keys.has(KPI_ORDERS_PERMISSION),
    inProgress: keys.has(KPI_ORDERS_PERMISSION),
    money: keys.has(PAYOUTS_VIEW),
    nextDays: [CAMPAIGNS_VIEW, PROMOTIONS_VIEW, CERTIFICATES_VIEW].some((key) => keys.has(key)),
  };
}

// The accounting Overview (accounting PR 2.1): its keys, its reads and their answers.

import type { DisputeMoney } from '../disputes/types.ts';
import type { PayoutFunding, PayoutMoney } from '../payouts/types.ts';
import type { CreditSummary } from '../wallet/types.ts';
import type { Widget } from '../dashboard/types.ts';
import type { WorkQueueAnswer } from '../work-queue/queues.ts';

export const PAYOUT_VIEW = 'commission-payouts.payout.view';
export const SETTLEMENT_VIEW = 'commission-payouts.settlement.view';
export const DISPUTE_VIEW = 'commission-payouts.dispute.view';
export const MONEY_CHECK_VIEW = 'commission-payouts.money-check.view';
export const CREDIT_VIEW = 'wallet.credit.view';

/** One of these opens the page; each part of it still needs the key of its own read. */
export const OVERVIEW_PERMISSIONS: readonly string[] = [
  PAYOUT_VIEW,
  SETTLEMENT_VIEW,
  DISPUTE_VIEW,
  MONEY_CHECK_VIEW,
  CREDIT_VIEW,
];

/** The work queues that are about money, of all an admin may see. */
export const MONEY_QUEUES = [
  'commission-payouts.payouts-to-approve',
  'commission-payouts.disputes-due',
  'commission-payouts.money-differences',
  'commission-payouts.failed-payouts',
  'payments.failed-webhooks',
  'wallet.credit-requests',
  'payments.restricted-accounts',
  'commission-payouts.payout-holds',
] as const;
export type MoneyQueue = (typeof MONEY_QUEUES)[number];

export const isMoneyQueue = (key: string): key is MoneyQueue =>
  (MONEY_QUEUES as readonly string[]).includes(key);

/** Answer of GET commission-payouts/admin/owed-to-sellers. */
export interface OwedToSellers {
  readonly countedAt: string;
  readonly total: PayoutMoney;
  readonly ready: PayoutMoney;
  readonly waiting: PayoutMoney;
  readonly inPayouts: PayoutMoney;
  readonly held: PayoutMoney;
  readonly blocked: PayoutMoney;
  readonly sellersOwe: PayoutMoney;
  readonly notScheduled: PayoutMoney;
  readonly nextRun: {
    readonly at: string;
    readonly day: string;
    readonly needed: PayoutMoney;
  } | null;
}

/** Answer of GET commission-payouts/admin/open-disputes. */
export interface OpenDisputes {
  readonly count: number;
  readonly amounts: readonly DisputeMoney[];
}

export interface NextRunAnswer {
  readonly owed: OwedToSellers;
  readonly funding: PayoutFunding;
}

type Read<T> = Widget<T> | null | Promise<Widget<T> | null>;

/** The page's reads: null without the key, else the answer or a promise of it. */
export interface OverviewSources {
  readonly queues: Read<WorkQueueAnswer>;
  readonly owed: Read<OwedToSellers>;
  readonly nextRun: Read<NextRunAnswer>;
  readonly credit: Read<CreditSummary>;
  readonly disputes: Read<OpenDisputes>;
}

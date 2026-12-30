// Answers of the Market commission routes (apps/api commission-payouts market-commission.dto.ts,
// ADR-0077). Rates are basis points, amounts minor units as text. Reading needs the view key, every
// change the protected manage key and a two-step code given for exactly that change.

import type { PayoutSettingCode } from './payout-numbers.tsx';

export const COMMISSION_VIEW_PERMISSION = 'commission-payouts.market-commission.view';
export const COMMISSION_MANAGE_PERMISSION = 'commission-payouts.market-commission.manage';
export const COMMISSION_HREF = '/settings/commission-payouts';
export const COMMISSION_PATH = 'commission-payouts/admin/market-commission';
export const COMMISSION_PREVIEW_PATH = `${COMMISSION_PATH}/preview`;
export const COMMISSION_VERSIONS_PATH = `${COMMISSION_PATH}/versions`;
export const COMMISSION_SCHEDULE_ACTION = 'commission-payouts.market-commission.schedule';
export const COMMISSION_CANCEL_ACTION = 'commission-payouts.market-commission.cancel';

export type CommissionSettingCode =
  'general-rate' | 'exclusive-customer' | 'dispute-lead-days' | PayoutSettingCode;
export type CommissionFieldName =
  'rateBps' | 'reductionBps' | 'floorBps' | 'months' | 'leadDays' | 'number';
/** Every number of a setting by its name; null: no lower commission. */
export type CommissionValue = Readonly<Partial<Record<CommissionFieldName, number>>> | null;

export interface CommissionField {
  readonly name: CommissionFieldName;
  readonly min: number;
  readonly max: number;
  /** Null: neither way costs sellers money. */
  readonly higherIsWorse: boolean | null;
}

export interface NextCommission {
  readonly id: string;
  readonly value: CommissionValue;
  readonly startsAt: string;
  readonly cancellable: boolean;
  readonly sellersTold: boolean;
}

export interface CommissionSetting {
  readonly setting: CommissionSettingCode;
  readonly fields: readonly CommissionField[];
  readonly value: CommissionValue;
  readonly since: string | null;
  readonly versionId: string | null;
  readonly next: NextCommission | null;
}

export type CommissionState = 'scheduled' | 'in-force' | 'ended' | 'cancelled';

export interface CommissionVersion {
  readonly id: string;
  readonly setting: CommissionSettingCode;
  readonly value: CommissionValue;
  readonly startsAt: string;
  readonly state: CommissionState;
  readonly reason: string;
  readonly scheduledAt: string;
  readonly scheduledBy: string | null;
  readonly cancelled: {
    readonly at: string;
    readonly by: string | null;
    readonly reason: string;
  } | null;
}

export interface Amount {
  readonly amount: string;
  readonly currency: string;
}

export interface CommissionPage {
  readonly now: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly settings: readonly CommissionSetting[];
  readonly versions: readonly CommissionVersion[];
  readonly sellersWithOwnRate: number;
  /** The categories with a commission difference of their own in force. */
  readonly categoriesWithDifference: number;
  readonly rewardsAllowed: boolean;
  readonly safety: {
    readonly largestTransfer: Amount | null;
    readonly dailyAlert: Amount | null;
    readonly bankChangeWaitHours: number | null;
    readonly firstPayoutByAdmin: boolean | null;
  };
}

export interface CommissionSum {
  readonly lines: number;
  readonly base: string;
  readonly now: string;
  readonly after: string;
}

export interface CommissionPreview {
  readonly setting: CommissionSettingCode;
  readonly before: CommissionValue;
  readonly after: NonNullable<CommissionValue>;
  readonly worseForSellers: boolean;
  readonly noticeHours: number;
  readonly startsAt: string;
  readonly earliestDay: string;
  readonly tooEarly: boolean;
  readonly subject: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly sellers: { readonly touched: number; readonly all: number } | null;
  /** Null: the setting does not touch the commission of a sale. */
  readonly sales: {
    readonly days: number;
    readonly standard: CommissionSum | null;
    readonly exclusive: CommissionSum;
    readonly rewarded: { readonly lines: number; readonly base: string };
  } | null;
}

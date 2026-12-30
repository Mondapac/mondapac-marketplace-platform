// The points program as the API sends it (marketing plan PR 6.2). Amounts are digit strings of
// minor units; a rate is hundredths of a point for one major unit: 150 is 1.5 points.

export const POINTS_VIEW = 'loyalty.program.view';
export const POINTS_PUBLISH = 'loyalty.program.publish';
export const POINTS_PROGRAM_HREF = '/points-program';
export const POINTS_PROGRAM_PATH = 'loyalty/admin/program';
/** What shops pay for the extra points they give (marketing plan PR 6.8). */
export const SHOP_POINTS_PATH = 'loyalty/admin/shop-points';

/** Amounts are minor units as digits, without tax. */
export interface ShopPointsPrice {
  readonly version: number;
  readonly pricePer100Minor: string;
  readonly currency: string;
}

export interface ShopPointsPriceView extends ShopPointsPrice {
  /** Whether shops can give extra points now. */
  readonly open: boolean;
  readonly maxPricePer100Minor: string;
  /** What 100 points give a buyer at most; null: no reward gives money. */
  readonly worthPer100Minor: string | null;
}
export const POINTS_LIMITS_PATH = 'loyalty/admin/limits';
export const POINTS_LIMIT_ACTIONS = {
  change: 'loyalty.points-limit.change',
  approve: 'loyalty.points-limit.approve',
  cancel: 'loyalty.points-limit.cancel',
} as const;

export const POINTS_TABS = ['earning', 'rewards'] as const;
export type PointsTab = (typeof POINTS_TABS)[number];

export interface RateRow {
  readonly fromMinor: string;
  readonly on: boolean;
  readonly base: number;
  /** A plan that is missing has the base rate. */
  readonly plans: Readonly<Record<string, number>>;
}

export const REWARD_KINDS = ['COUPON', 'FREE_DELIVERY', 'STORE_CREDIT', 'PLAN'] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];
export interface Reward {
  /** Null: not published yet. */
  readonly id: string | null;
  readonly kind: RewardKind;
  readonly on: boolean;
  readonly points: number;
  /** Times per buyer; null: no limit. */
  readonly perMonth: number | null;
  readonly perYear: number | null;
  readonly amountMinor?: string;
  readonly minSpendMinor?: string;
  readonly days?: number;
  readonly planId?: string;
  readonly months?: number;
  /** Null: as many as the plan has. */
  readonly freeDeliveriesPerMonth?: number | null;
}

/** The ways to earn beside a purchase (PR 6.5), in the order of the API. */
export const ACTIVITY_KINDS = [
  'FIRST_ORDER',
  'ACCOUNT_COMPLETE',
  'SHOPS_IN_MONTH',
  'NEW_SHOP',
  'NEW_CATEGORY',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export interface ActivityWay {
  readonly kind: ActivityKind;
  readonly on: boolean;
  readonly points: number;
  /** Times a month, of a new shop or category; null: once, or once a month. */
  readonly perMonth: number | null;
  /** How many shops, of the mission that counts them. */
  readonly shops: number | null;
}
export interface Activities {
  readonly ways: readonly ActivityWay[];
  /** The most points one buyer gets for these a month. */
  readonly monthCap: number;
  /** The most points all buyers of the Market get for these a month. */
  readonly monthBudget: number;
}

export interface ProgramDraft {
  readonly rates: readonly RateRow[];
  readonly rewards: readonly Reward[];
  readonly expiryMonths: number;
  /** Null: none was ever set. */
  readonly activities: Activities | null;
}
export interface ProgramVersion extends ProgramDraft {
  readonly version: number;
  readonly currency: string;
  /** It takes something away from buyers. */
  readonly worse: boolean;
  readonly startsAt: string;
  readonly publishedAt: string;
  readonly cancelledAt: string | null;
}
export interface ProgramHistoryItem extends ProgramVersion {
  readonly publishedByName: string | null;
}
export interface ProgramHistory {
  readonly items: readonly ProgramHistoryItem[];
  readonly next: number | null;
}

export type ProgramLoss =
  | {
      readonly kind: 'RATE';
      /** Null: buyers without a plan. */
      readonly planId: string | null;
      readonly fromMinor: string;
      readonly before: number;
      readonly after: number;
    }
  | {
      readonly kind: 'REWARD';
      readonly rewardId: string;
      readonly change: 'REMOVED' | 'DEARER' | 'WORSE';
    }
  | { readonly kind: 'LIFE'; readonly before: number; readonly after: number };

/** What a change takes away from the ways to earn; kind null: the most points a month. */
export interface ActivityLoss {
  readonly kind: ActivityKind | null;
  readonly change: 'REMOVED' | 'LESS' | 'HARDER';
}

export interface PlanColumn {
  readonly id: string;
  readonly name: string;
  readonly programName: string;
  /** Only a published plan can be a reward. */
  readonly published: boolean;
}
export interface PointsProgram {
  readonly current: ProgramVersion | null;
  readonly scheduled: (ProgramVersion & { readonly losses: readonly ProgramLoss[] }) | null;
  readonly lastVersion: number;
  readonly name: { readonly version: number; readonly name: string } | null;
  readonly plans: readonly PlanColumn[];
  readonly currency: string;
  readonly timeZone: string;
  readonly limits: {
    readonly maxRewardMinor: string;
    readonly maxReturnBps: number;
    readonly minDeliveryPoints: number;
    readonly minPlanMonthPoints: number;
    /** False: a change that takes something away is refused, as buyers are not told yet. */
    readonly lossNoticeOn: boolean;
  };
  /** The first Market day (`YYYY-MM-DD`) on which such a change may start. */
  readonly earliestWorseStart: string;
  /** How many days before such a change buyers are told. */
  readonly noticeDays: number;
  /** Points the ways beside a purchase gave this month. */
  readonly activitiesGiven: number;
  readonly enabled: boolean;
  readonly taxConfirmed: boolean;
}

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}
export interface ProgramPreview {
  readonly fields: readonly FieldIssue[];
  readonly losses: readonly ProgramLoss[];
  readonly activityLosses: readonly ActivityLoss[];
  readonly unchanged: boolean;
  /** The first day it can start (`YYYY-MM-DD`); null: at once. */
  readonly earliestStart: string | null;
  readonly cost: {
    /** What 100 major units of goods cost with the best money reward, at most. */
    readonly rows: readonly {
      readonly fromMinor: string;
      readonly baseMinor: string;
      readonly plans: Readonly<Record<string, string>>;
    }[];
    readonly lowBps: number;
    readonly highBps: number;
    /** The whole monthly budget of the other ways to earn; null while none is on. */
    readonly activitiesMinor: string | null;
  } | null;
  readonly month: {
    readonly salesMinor: string;
    readonly lowMinor: string;
    readonly highMinor: string;
  } | null;
}

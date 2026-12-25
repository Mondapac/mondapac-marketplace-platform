// What the panel reads of the marketing routes (apps/api marketing, marketing plan PR 4.1): the
// Campaigns super list, one campaign with its promotions, the occasions and their calendar. Amounts are
// digit strings of minor units; instants are ISO strings; the days of an occasion are plain days.

import type { CampaignContent } from './campaign-content.ts';
import type { BudgetUse, Funding, PromotionStatus, PromotionType } from '../promotions/types.ts';

export const CAMPAIGNS_VIEW = 'marketing.campaign.view';
export const CAMPAIGNS_MANAGE = 'marketing.campaign.manage';

/** The list route; its counts and its file are below it. */
export const CAMPAIGNS_LIST_PATH = 'marketing/admin/campaign-list';
export const CAMPAIGNS_WRITE_PATH = 'marketing/admin/campaigns';
export const CAMPAIGN_OPTIONS_PATH = 'marketing/admin/campaigns/form-options';
/** The key of the list's saved filters in the shared registry. */
export const CAMPAIGNS_SAVED_KEY = 'admin.marketing.campaigns';
/** An id of the address bar is read only when it is one: the other routes are beside `/:id`. */
export const isCampaignId = (text: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text);
export const campaignPath = (id: string): string =>
  `${CAMPAIGNS_WRITE_PATH}/${encodeURIComponent(id)}`;
export const calendarPath = (year: number): string =>
  `marketing/admin/calendar?from=${year}-01-01&to=${year}-12-31`;
/** The occasions of the Market: read with a year, added to without one. */
export const OCCASIONS_PATH = 'marketing/admin/occasions';
export const occasionsPath = (year: number): string => `${OCCASIONS_PATH}?year=${year}`;
export const occasionItemPath = (key: string): string =>
  `${OCCASIONS_PATH}/${encodeURIComponent(key)}`;
/** The days of an occasion in one year. */
export const occasionPath = (key: string, year: number): string =>
  `${occasionItemPath(key)}/${year}`;

export const CAMPAIGNS_HREF = '/campaigns';
export const NEW_CAMPAIGN_HREF = `${CAMPAIGNS_HREF}/new`;
export const CALENDAR_HREF = `${CAMPAIGNS_HREF}/calendar`;
export const campaignHref = (id: string): string => `${CAMPAIGNS_HREF}/${encodeURIComponent(id)}`;
export const editCampaignHref = (id: string): string => `${campaignHref(id)}/edit`;
export const duplicateCampaignHref = (id: string): string =>
  `${NEW_CAMPAIGN_HREF}?from=${encodeURIComponent(id)}`;
/** The form filled from an occasion's template. */
export const occasionCampaignHref = (key: string, year: number): string =>
  `${NEW_CAMPAIGN_HREF}?occasion=${encodeURIComponent(key)}&year=${year}`;
export const calendarHref = (year: number): string => `${CALENDAR_HREF}?year=${year}`;
export const OCCASIONS_HREF = `${CAMPAIGNS_HREF}/occasions`;
export const occasionsHref = (year: number): string => `${OCCASIONS_HREF}?year=${year}`;

/** The years an occasion may have (the API refuses others). */
export const MIN_YEAR = 2020;
export const MAX_YEAR = 2100;
/** A year of the address bar, or null for anything else. */
export function yearOf(text: unknown): number | null {
  if (typeof text !== 'string' || !/^[0-9]{4}$/.test(text)) return null;
  const year = Number(text);
  return year >= MIN_YEAR && year <= MAX_YEAR ? year : null;
}
/** The year an admin plans on a day of the Market (`YYYY-MM-DD`): in December, the next one. */
export const planningYear = (today: string): number =>
  Number(today.slice(0, 4)) + (today.slice(5, 7) === '12' ? 1 : 0);

export const GOALS = [
  'NEW_BUYERS',
  'REPEAT_ORDERS',
  'BIGGER_BASKET',
  'NEW_SELLERS',
  'CATEGORY_SALES',
] as const;
export type CampaignGoal = (typeof GOALS)[number];
export const KINDS = ['PLATFORM', 'CO_FUNDED', 'LOCAL'] as const;
export type CampaignKind = (typeof KINDS)[number];
export type CampaignState = 'DRAFT' | 'SCHEDULED' | 'RUNNING' | 'ENDED';

export interface Campaign {
  readonly id: string;
  readonly name: string;
  readonly goal: CampaignGoal;
  readonly kind: CampaignKind;
  readonly occasion: { readonly key: string; readonly year: number } | null;
  readonly state: CampaignState;
  readonly startsAt: string;
  readonly endsAt: string;
  /** Null: no total limit. */
  readonly budgetMinor: string | null;
  /** What the platform paid through the promotions while the campaign ran. */
  readonly spentMinor: string;
  readonly budgetLevel: 'OK' | 'NEAR' | 'USED_UP';
  /** Null before the first budget check. */
  readonly spentCheckedAt: string | null;
  readonly currency: string;
  readonly zones: readonly string[];
  /** The version a change was decided on. */
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CampaignRow extends Campaign {
  /** Null without an occasion, and once its occasion left the list of the Market. */
  readonly occasionName: string | null;
  readonly promotionCount: number;
}

export type OfferIssue =
  | 'missing'
  | 'waiting-approval'
  | 'rejected'
  | 'paused'
  | 'ended'
  | 'budget-used-up'
  | 'outside-dates'
  | 'test-mode'
  | 'no-sellers';

export interface CampaignPart {
  readonly promotionId: string;
  /** Null: the promotion cannot be found any more. */
  readonly offer: {
    readonly name: string;
    readonly type: PromotionType;
    readonly code: string | null;
    readonly funding: Funding;
    readonly status: PromotionStatus;
    readonly startsAt: string;
    readonly endsAt: string | null;
    readonly testMode: boolean;
    readonly joinedSellers: number;
  } | null;
  /** What the platform paid through it for this campaign. */
  readonly countedMinor: string;
  /** Empty: ready. */
  readonly issues: readonly OfferIssue[];
}

export interface CampaignDetail extends Campaign {
  readonly occasionName: string | null;
  readonly offers: {
    /** Why the promotions are not shown, when they are not. */
    readonly state: 'read' | 'denied' | 'off' | 'unavailable';
    readonly count: number;
    readonly notReady: number | null;
    readonly items: readonly CampaignPart[];
  };
  /** Its landing pages, popups, slides and showcases (PR 4.2). */
  readonly content: CampaignContent;
}

/** An occasion of the Market, a ready template for a campaign. */
export interface Occasion {
  readonly key: string;
  readonly name: string;
  /** When it usually falls, in words. */
  readonly when: string;
  readonly categories: readonly string[];
  readonly leadWeeks: number;
  readonly suggestedText: string;
}
export interface CalendarOccasion extends Occasion {
  readonly year: number;
  /** Null with the other two: no admin confirmed this year yet. */
  readonly startsOn: string | null;
  /** The last day, included. */
  readonly endsOn: string | null;
  readonly prepareFrom: string | null;
}

/** An occasion as the Occasions page lists it. */
export interface OccasionRow extends Occasion {
  /** Off: not offered to a new campaign and not in the calendar. */
  readonly shown: boolean;
  /** 0: the one the Market started with, as nobody changed it yet. */
  readonly version: number;
  /** Campaigns that have it, in any state. */
  readonly campaigns: number;
  /** Null with `endsOn`: no admin confirmed the year of the page yet. */
  readonly startsOn: string | null;
  readonly endsOn: string | null;
}
export interface MarketOccasions {
  readonly year: number;
  readonly occasions: readonly OccasionRow[];
}

export interface CampaignOptions {
  readonly currency: string;
  readonly timeZone: string;
  readonly budgetStepUpMinor: string;
  readonly occasions: readonly Occasion[];
  /** Hidden ones that older campaigns may have; not offered to a new choice. */
  readonly earlierOccasions: readonly Occasion[];
}

export interface MarketingCalendar {
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
  readonly campaigns: readonly Campaign[];
  readonly truncated: boolean;
  readonly occasions: readonly CalendarOccasion[];
}

export const canEditCampaign = (state: CampaignState): boolean => state !== 'ENDED';

/** The share of the budget used, for the bar; null without a total limit. */
export function budgetUseOf({
  budgetMinor,
  spentMinor,
  budgetLevel,
}: Pick<Campaign, 'budgetMinor' | 'spentMinor' | 'budgetLevel'>): BudgetUse | null {
  if (budgetMinor === null) return null;
  const budget = BigInt(budgetMinor);
  const percent = budget === 0n ? 100n : (BigInt(spentMinor) * 100n) / budget;
  return {
    percent: Number(percent < 0n ? 0n : percent > 100n ? 100n : percent),
    level: ({ OK: 'ok', NEAR: 'warning', USED_UP: 'used-up' } as const)[budgetLevel],
  };
}

import type { Temporal } from '@mondapac/shared-kernel';

// How much of its budget a running campaign used (marketing plan section 6). What counts is what
// the platform pays: a seller's part of a shared discount is not the campaign's money. Pure.

export const BUDGET_LEVELS = ['OK', 'NEAR', 'USED_UP'] as const;
export type BudgetLevel = (typeof BUDGET_LEVELS)[number];

/** The admins are told when this share of the budget is used, again if a refund took it lower. */
export const CAMPAIGN_BUDGET_WARNING_PERCENT = 80n;

/** What a campaign spent, as the budget check last read it. */
export interface CampaignSpend {
  readonly minor: bigint;
  readonly level: BudgetLevel;
  /** Null: the campaign has not run yet. */
  readonly checkedAt: Temporal.Instant | null;
}
export const NOTHING_SPENT: CampaignSpend = { minor: 0n, level: 'OK', checkedAt: null };

export function budgetLevelOf(spentMinor: bigint, budgetMinor: bigint | null): BudgetLevel {
  if (budgetMinor === null) return 'OK';
  if (spentMinor >= budgetMinor) return 'USED_UP';
  return spentMinor * 100n >= budgetMinor * CAMPAIGN_BUDGET_WARNING_PERCENT ? 'NEAR' : 'OK';
}

export const levelRises = (before: BudgetLevel, after: BudgetLevel): boolean =>
  BUDGET_LEVELS.indexOf(after) > BUDGET_LEVELS.indexOf(before);

/** A promotion of a campaign, as the campaign counts it. */
export interface LinkSpend {
  /** The promotion's own platform spend when the campaign began to count it; null until then. */
  readonly fromMinor: bigint | null;
  /** What it spent for the campaign since. */
  readonly spentMinor: bigint;
}

/**
 * A new reading of a promotion's platform spend. The first one only sets where counting starts:
 * what the promotion spent before the campaign is not the campaign's. A refund lowers a reading,
 * never below nothing.
 */
export function countSpend(link: LinkSpend, platformSpentMinor: bigint): LinkSpend {
  const fromMinor = link.fromMinor ?? platformSpentMinor;
  const spent = platformSpentMinor - fromMinor;
  return { fromMinor, spentMinor: spent > 0n ? spent : 0n };
}

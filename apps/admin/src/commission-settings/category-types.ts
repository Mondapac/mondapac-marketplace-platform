import type { CommissionState } from './types.ts';

// Answers of the routes of the categories' commission differences (apps/api commission-payouts
// category-difference.dto.ts, ADR-0077): points on the general rate, in basis points. The view and manage
// keys and the two-step actions are those of the Market's commission.

export const CATEGORIES_HREF = '/settings/commission-payouts/categories';
export const CATEGORIES_PATH = 'commission-payouts/admin/category-differences';
export const CATEGORIES_PREVIEW_PATH = `${CATEGORIES_PATH}/preview`;
export const CATEGORIES_VERSIONS_PATH = `${CATEGORIES_PATH}/versions`;

/** Null: none of its own, the category follows the one above it. 0: the general rate, whatever is above. */
export type Difference = number | null;

export interface NextDifference {
  readonly id: string;
  readonly differenceBps: Difference;
  readonly startsAt: string;
  readonly cancellable: boolean;
  readonly sellersTold: boolean;
}

export interface CategoryDifference {
  readonly categoryId: string;
  /** The names from the root to the category: "Pantry > Dates". */
  readonly path: string;
  /** False: archived or merged, no product counts in it any more. */
  readonly inUse: boolean;
  readonly differenceBps: Difference;
  readonly since: string | null;
  readonly versionId: string;
  readonly next: NextDifference | null;
}

export interface CommissionCategory {
  readonly id: string;
  readonly path: string;
  /** The points its products carry now, its own or those of a category above it. */
  readonly effectiveBps: number;
}

export interface CategoryDifferenceVersion {
  readonly id: string;
  readonly categoryId: string;
  readonly categoryPath: string;
  readonly differenceBps: Difference;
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

export interface CategoriesPage {
  readonly now: string;
  readonly timeZone: string;
  readonly maxDifferenceBps: number;
  readonly generalRateBps: number;
  readonly generalNext: { readonly rateBps: number; readonly startsAt: string } | null;
  readonly differences: readonly CategoryDifference[];
  readonly categories: readonly CommissionCategory[];
  readonly versions: readonly CategoryDifferenceVersion[];
  readonly sellersWithOwnRate: number;
}

export interface CategoryPreview {
  readonly categoryId: string;
  readonly categoryPath: string;
  readonly before: Difference;
  readonly after: Difference;
  /** With the general rate that holds at the start. */
  readonly rateBefore: number;
  readonly rateAfter: number;
  readonly categoriesBelow: number;
  readonly direction: 'worse' | 'better' | 'neutral' | 'same';
  readonly noticeHours: number;
  readonly startsAt: string;
  readonly earliestDay: string;
  readonly tooEarly: boolean;
  /** What the two-step code is asked for. */
  readonly subject: string;
  readonly timeZone: string;
  readonly sellers: { readonly touched: number; readonly all: number } | null;
}

/** The rate with the points: never under 0 or over the highest rate, as the API counts it. */
export const rateWith = (
  { generalRateBps, maxDifferenceBps }: Pick<CategoriesPage, 'generalRateBps' | 'maxDifferenceBps'>,
  points: number,
): number => Math.min(Math.max(generalRateBps + points, 0), maxDifferenceBps);

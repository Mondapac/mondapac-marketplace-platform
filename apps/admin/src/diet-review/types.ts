// The Diet review queue of food facts (catalog, diet and allergen DA2 API, DA3 page): the rows the
// admin list reads, the single read with the facts, and the codes the page names.

export const API_DIET_REVIEWS = 'catalog/admin/diet-reviews';
export const DIET_REVIEWS_SAVED_KEY = 'admin.catalog.diet-reviews';
export const VIEW_PERMISSION = 'catalog.product.view';
export const APPROVE_PERMISSION = 'catalog.product.approve';

/** The status views: Open first (the work), then the decided ones and every row. */
export const DIET_REVIEW_VIEWS = ['open', 'approved', 'rejected', 'superseded', 'all'] as const;
export type DietReviewView = (typeof DIET_REVIEW_VIEWS)[number];
export type DietReviewStatus = Exclude<DietReviewView, 'all'>;

export const DIET_REVIEW_REASONS = [
  'legal-claim',
  'high-risk-allergen',
  'animal-free-claim',
  'energy-mismatch',
  'sample',
  'buyer-report',
  'label-mismatch',
] as const;

export const DIET_REVIEW_REJECT_REASONS = [
  'label-photo-missing',
  'label-photo-unreadable',
  'differs-from-label',
  'claim-not-supported',
  'other',
] as const;
export type DietReviewRejectReason = (typeof DIET_REVIEW_REJECT_REASONS)[number];

/** The longest note on a decision (never shown to the seller). */
export const DIET_NOTE_MAX = 2000;

/** The nutrients of the per-100 panel, in label order. */
export const NUTRIENTS = [
  'energy',
  'protein',
  'fatTotal',
  'fatSaturated',
  'carbohydrate',
  'sugars',
  'sodium',
] as const;

export interface DietReviewRow {
  readonly id: string;
  readonly version: number;
  readonly status: DietReviewStatus;
  readonly reasons: readonly string[];
  readonly productId: string;
  readonly productCode: string | null;
  readonly productName: string | null;
  readonly scope: 'platform' | 'seller';
  readonly sellerId: string | null;
  readonly storeName: string | null;
  readonly openedAt: string;
  readonly decidedAt: string | null;
  readonly rejectReason: DietReviewRejectReason | null;
}

export interface DietReviewFacts {
  readonly diet: readonly string[];
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
  readonly statementComplete: boolean;
  readonly basis: 'per-100g' | 'per-100ml' | null;
  readonly nutrition: Readonly<Record<string, number>>;
  readonly ingredients: string | null;
  readonly energyMismatch: boolean;
}

/** The buyer report reasons, in the order the storefront offers them. */
export const DIET_REPORT_REASONS = [
  'allergen-not-listed',
  'allergen-listed-wrongly',
  'diet-label-wrong',
  'nutrition-wrong',
  'ingredients-wrong',
  'other',
] as const;

/** The API's frequent-reporter rule (catalog FREQUENT_REPORTER_*), named in the page's text. */
export const FREQUENT_REPORTER_REPORTS = 10;
export const FREQUENT_REPORTER_WINDOW_DAYS = 7;

/** The buyers' reports of a mistake on a row: counts only, never a buyer. */
export interface DietBuyerReports {
  readonly count: number;
  readonly reasons: Readonly<Record<string, number>>;
  /** A report of this row reopened facts an admin had approved. */
  readonly reopenedApproval: boolean;
  /** Reports from accounts that report a lot now (10 or more in 7 days). */
  readonly frequentReporters: number;
}

export interface DietReviewDetail extends DietReviewRow {
  readonly facts: DietReviewFacts | null;
  /** Absent from an older API answer: read as no reports. */
  readonly buyerReports?: DietBuyerReports;
  /** Present for an admin holding the approve key only. */
  readonly note?: string | null;
}

/** The names of the food codes (allergens and diets) in the panel's locale; a code shows bare. */
export interface FoodNames {
  readonly allergens: Readonly<Record<string, string>>;
  readonly diets: Readonly<Record<string, string>>;
}

export const dietReviewName = (row: Pick<DietReviewRow, 'productName' | 'productCode' | 'id'>) =>
  row.productName ?? row.productCode ?? row.id.slice(0, 8);

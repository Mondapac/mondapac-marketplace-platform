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

export interface DietReviewDetail extends DietReviewRow {
  readonly facts: DietReviewFacts | null;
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

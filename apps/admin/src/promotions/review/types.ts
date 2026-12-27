import type { PromotionDetail, PromotionOwner, PromotionStatus, PromotionType } from '../types.ts';

// What the panel reads of the review queue of seller promotions (apps/api promotions, marketing
// plan PR 0.5): the super list, one entry with what an admin needs to decide it, and the decision.

export const REVIEWS_LIST_PATH = 'promotions/admin/reviews/list';
export const REVIEWS_COUNT_PATH = 'promotions/admin/reviews/count';
export const reviewPath = (id: string): string =>
  `promotions/admin/reviews/${encodeURIComponent(id)}`;
/** The key of the queue's saved filters in the shared registry. */
export const REVIEWS_SAVED_KEY = 'admin.promotions.reviews';

export const REVIEW_REASONS = ['NEW_SELLER', 'HIGH_DISCOUNT', 'POST_REVIEW'] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];
export type ReviewStatus = 'OPEN' | 'APPROVED' | 'REJECTED';

export const REJECTION_REASONS = [
  'MISLEADING',
  'DISCOUNT_TOO_HIGH',
  'WRONG_PRODUCTS',
  'NAME_OR_TEXT',
  'OTHER',
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];
export const REJECTION_NOTE_MAX = 500;

/** The types a seller can create: the only ones the queue holds. */
export const SELLER_TYPES: readonly PromotionType[] = [
  'SELLER_SALE',
  'CART_DISCOUNT',
  'CART_CODE',
  'BUY_X_GET_Y',
  'MULTI_BUY',
  'BUNDLE',
  'FLASH_SALE',
  'CUSTOMER_GROUP',
  'STORE_FOLLOWER',
  'CASHBACK',
];

/** The promotion of an entry as it is now; `updatedAt` is the version a decision is made on. */
export type ReviewedPromotion = Omit<
  PromotionDetail,
  'displayStatus' | 'seller' | 'openReviewId' | 'openApproval' | 'rejection'
> & { readonly updatedAt: string };

export interface ReviewRow {
  readonly review: {
    readonly id: string;
    readonly reason: ReviewReason;
    readonly status: ReviewStatus;
    readonly openedAt: string;
    readonly decidedAt: string | null;
    readonly rejection: PromotionDetail['rejection'];
  };
  readonly promotion: ReviewedPromotion;
  readonly displayStatus: PromotionStatus;
  readonly seller: PromotionOwner;
}

export interface ReviewDetail extends ReviewRow {
  /** Empty: every product of the store. A null name: not published now, or it cannot be read. */
  readonly products: readonly { readonly id: string; readonly name: string | null }[];
  readonly history: {
    readonly approved: number;
    readonly rejected: number;
    readonly latest: readonly {
      readonly promotionId: string;
      readonly name: string;
      readonly status: ReviewStatus;
      readonly openedAt: string;
      readonly rejectionReason: RejectionReason | null;
    }[];
  };
  readonly sellerActiveSince: string | null;
}

/** What a decision needs: the entry, and the version of the promotion the admin saw. */
export interface ReviewTarget {
  readonly id: string;
  readonly name: string;
  readonly version: string;
}
export const targetOf = ({ review, promotion }: ReviewRow): ReviewTarget => ({
  id: review.id,
  name: promotion.name,
  version: promotion.updatedAt,
});

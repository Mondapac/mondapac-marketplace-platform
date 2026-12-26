import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import {
  PROMOTIONS_OWN_PROMOTION_MANAGE,
  PROMOTIONS_PROMOTION_MANAGE,
  PROMOTIONS_PROMOTION_VIEW,
  PROMOTIONS_REFERRAL_DECIDE,
  PROMOTIONS_REFERRAL_VIEW,
} from '../../contracts/permissions';
import {
  COUPON_FILTER_KEYS,
  COUPON_LIST_SORTS,
  COUPON_LIST_VIEWS,
  readCouponSelector,
} from '../coupon-list-flow';
import {
  REVIEW_FILTER_KEYS,
  REVIEW_LIST_SORTS,
  REVIEW_LIST_VIEWS,
  readReviewSelector,
} from '../review-list-flow';
import {
  REFERRAL_FILTER_KEYS,
  REFERRAL_LIST_SORTS,
  REFERRAL_LIST_VIEWS,
  readReferralSelector,
} from '../referral-list-flow';
import {
  OWN_AMOUNT_FILTER_KEYS,
  OWN_AMOUNT_SORTS,
  OWN_AMOUNT_VIEWS,
  readOwnAmountSelector,
  type OwnAmountKind,
} from '../own-amount-list-flow';
import {
  OWN_PROMOTION_FILTER_KEYS,
  OWN_PROMOTION_VIEWS,
  readOwnPromotionSelector,
} from '../own-promotion-list-flow';
import {
  PROMOTION_FILTER_KEYS,
  PROMOTION_LIST_SORTS,
  PROMOTION_LIST_VIEWS,
  readPromotionSelector,
} from '../promotion-list-flow';

// The admin Promotions list registers with `lists` so it has saved filters through the generic
// routes. The selector keys go through the list's own reading, so a saved value is one the list
// accepts. Sharing with everyone needs the key that manages promotions; a shared filter that asks
// for money is refused by the list itself for a Viewer.

const PROMOTIONS: ListDefinition = {
  listKey: 'admin.promotions.promotions',
  population: 'admin',
  viewKey: PROMOTIONS_PROMOTION_VIEW.key,
  shareKey: PROMOTIONS_PROMOTION_MANAGE.key,
  parsePayload: savedListPayloadParser({
    views: PROMOTION_LIST_VIEWS,
    filterKeys: PROMOTION_FILTER_KEYS,
    sorts: PROMOTION_LIST_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readPromotionSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          type: selector.types.length === 0 ? null : selector.types.join(','),
          owner: selector.owner,
          funding: selector.funding,
          status: selector.status,
          budget: selector.budget,
        }),
      };
    },
  }),
};

/** The review queue of seller promotions: seen and shared by who manages promotions. */
const PROMOTION_REVIEWS: ListDefinition = {
  listKey: 'admin.promotions.reviews',
  population: 'admin',
  viewKey: PROMOTIONS_PROMOTION_MANAGE.key,
  shareKey: PROMOTIONS_PROMOTION_MANAGE.key,
  parsePayload: savedListPayloadParser({
    views: REVIEW_LIST_VIEWS,
    filterKeys: REVIEW_FILTER_KEYS,
    sorts: REVIEW_LIST_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readReviewSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          reason: selector.reasons.length === 0 ? null : selector.reasons.join(','),
          type: selector.types.length === 0 ? null : selector.types.join(','),
          seller: selector.sellerId,
        }),
      };
    },
  }),
};

/** The coupons (marketing plan PR 1.4). A customer in a saved filter is an id only. */
const COUPONS: ListDefinition = {
  listKey: 'admin.promotions.coupons',
  population: 'admin',
  viewKey: PROMOTIONS_PROMOTION_VIEW.key,
  shareKey: PROMOTIONS_PROMOTION_MANAGE.key,
  parsePayload: savedListPayloadParser({
    views: COUPON_LIST_VIEWS,
    filterKeys: COUPON_FILTER_KEYS,
    sorts: COUPON_LIST_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readCouponSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          kind: selector.kinds.length === 0 ? null : selector.kinds.join(','),
          source: selector.sources.length === 0 ? null : selector.sources.join(','),
          status: selector.status,
          mode: selector.mode,
          customer: selector.customerAccountId,
        }),
      };
    },
  }),
};

/** The buyer referrals (marketing plan PR 3.3). A customer in a saved filter is an id only. */
const REFERRALS: ListDefinition = {
  listKey: 'admin.promotions.referrals',
  population: 'admin',
  viewKey: PROMOTIONS_REFERRAL_VIEW.key,
  shareKey: PROMOTIONS_REFERRAL_DECIDE.key,
  parsePayload: savedListPayloadParser({
    views: REFERRAL_LIST_VIEWS,
    filterKeys: REFERRAL_FILTER_KEYS,
    sorts: REFERRAL_LIST_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readReferralSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          reason: selector.reasons.length === 0 ? null : selector.reasons.join(','),
          refusal: selector.refusals.length === 0 ? null : selector.refusals.join(','),
          customer: selector.customerAccountId,
        }),
      };
    },
  }),
};

/** "Free delivery by area" and "Free delivery by seller": for who manages promotions. */
const ownAmounts = (kind: OwnAmountKind): ListDefinition => ({
  listKey: `admin.promotions.free-delivery-${kind}`,
  population: 'admin',
  viewKey: PROMOTIONS_PROMOTION_MANAGE.key,
  shareKey: PROMOTIONS_PROMOTION_MANAGE.key,
  parsePayload: savedListPayloadParser({
    views: OWN_AMOUNT_VIEWS[kind],
    filterKeys: OWN_AMOUNT_FILTER_KEYS[kind],
    sorts: OWN_AMOUNT_SORTS[kind],
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readOwnAmountSelector(kind, query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          region: selector.regions.length === 0 ? null : selector.regions.join(','),
          delivers: selector.delivers,
          amountFrom: selector.amountFrom?.toString() ?? null,
          amountTo: selector.amountTo?.toString() ?? null,
        }),
      };
    },
  }),
});

// The seller's own list (marketing plan PR 0.6). One set of filters per store: a member who may
// manage the store's promotions may share one with the store.
const OWN_PROMOTIONS: ListDefinition = {
  listKey: 'seller.promotions.promotions',
  population: 'seller',
  viewKey: PROMOTIONS_OWN_PROMOTION_MANAGE.key,
  shareKey: PROMOTIONS_OWN_PROMOTION_MANAGE.key,
  parsePayload: savedListPayloadParser({
    views: OWN_PROMOTION_VIEWS,
    filterKeys: OWN_PROMOTION_FILTER_KEYS,
    sorts: PROMOTION_LIST_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readOwnPromotionSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          type: selector.types.length === 0 ? null : selector.types.join(','),
          status: selector.status,
          budget: selector.budget,
        }),
      };
    },
  }),
};

export const PROMOTIONS_LISTS: readonly ListDefinition[] = [
  PROMOTIONS,
  PROMOTION_REVIEWS,
  COUPONS,
  REFERRALS,
  OWN_PROMOTIONS,
  ownAmounts('areas'),
  ownAmounts('sellers'),
];

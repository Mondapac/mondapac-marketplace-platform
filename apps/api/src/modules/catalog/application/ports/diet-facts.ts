import type { AttributeValues, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { DietReviewDecision } from '../../domain/diet-review';
import type { ComputedDietThresholds } from '../../domain/food-facts';
import type { OfferHandling } from '../../domain/offer-handling';

/** One published Offer and the values of its product's current published revision. */
export interface DietFactsSource {
  readonly offerId: Id<'Offer'>;
  readonly productId: Id<'Product'>;
  readonly sellerId: Id<'Seller'>;
  /** The Offer's handling, or null (none yet: counts as handled on site). */
  readonly handling: OfferHandling | null;
  readonly attributeValues: AttributeValues;
}

/** What the Diet review queue holds for one product's facts fingerprint. */
export interface DietFactsReviewRow {
  readonly productId: Id<'Product'>;
  readonly factsHash: string;
  readonly openRow: boolean;
  readonly latestDecision: DietReviewDecision | null;
}

/** The reads of `dietFacts` (diet and allergen DA2), in one read-only unit. */
export interface DietFactsReader {
  /**
   * The published Offers among `offerIds` whose product has a published revision, with its values.
   * Unknown ids, another Market's and an Offer not published are absent.
   */
  sources(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<readonly DietFactsSource[]>;

  /** Per asked (product, fingerprint): an open row with it, and the latest decision on it. */
  reviewStates(
    market: MarketContext,
    asked: readonly { readonly productId: Id<'Product'>; readonly factsHash: string }[],
  ): Promise<readonly DietFactsReviewRow[]>;

  /**
   * The Market's allergen list in its order: the active options of the published "Contains"
   * attribute. Empty when the Market has none (no "free from" can show).
   */
  offeredAllergens(market: MarketContext): Promise<readonly string[]>;
}
export const DIET_FACTS_READER = Symbol('CATALOG_DIET_FACTS_READER');

/**
 * The sellers' shop-level "may contain" (`SellersFacade.handledAllergensOf`). `unavailable` on any
 * refusal or error: the caller fails closed and never reads it as "nothing handled".
 */
export interface HandledAllergensReader {
  of(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, readonly string[]> | 'unavailable'>;
}
export const HANDLED_ALLERGENS_READER = Symbol('CATALOG_HANDLED_ALLERGENS_READER');

/** The Market's computed-label thresholds (`SettingsFacade.foodDataSettings`; never an error). */
export interface FoodThresholdsReader {
  thresholds(context: CallContext): Promise<ComputedDietThresholds>;
}
export const FOOD_THRESHOLDS_READER = Symbol('CATALOG_FOOD_THRESHOLDS_READER');

/**
 * Whether the Market shows buyers diet and allergen data (`SettingsFacade.foodDataSettings`,
 * `buyerDisplay`, the admin's Food data switch). False on any doubt: the data stays hidden.
 */
export interface FoodBuyerDisplayReader {
  shown(context: CallContext): Promise<boolean>;
}
export const FOOD_BUYER_DISPLAY_READER = Symbol('CATALOG_FOOD_BUYER_DISPLAY_READER');

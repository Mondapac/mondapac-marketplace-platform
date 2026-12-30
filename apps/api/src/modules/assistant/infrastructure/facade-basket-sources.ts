import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { OwnFoodPreferences } from '../../customers';
import type { SearchAssistantFacade } from '../../search';
import type { SellUnit } from '../domain/basket-units';
import type { BasketSources, FoodProfileFailure } from '../application/ports/basket-sources';
import type { BasketCandidate, CartMode } from '../domain/plan-basket';
import type { DietFacts, SavedFoodProfile } from '../domain/diet-constraint';

/** The most Offers one `dietFacts` call carries (catalog's facade batch). */
export const DIET_FACTS_BATCH = 200;

/**
 * The food reads of a plan (stage 5), each over another module's facade with the buyer's own
 * context. Any of them may throw: the caller fails closed.
 */
export interface FoodReads {
  readonly dietFacts: (
    context: CallContext,
    offerIds: readonly string[],
  ) => Promise<Result<ReadonlyMap<string, DietFacts>, unknown>>;
  /** An error with the code `consent-outdated` is passed on; any other is `unavailable`. */
  readonly profile: (
    context: CallContext,
  ) => Promise<Result<SavedFoodProfile | null, { readonly code: string }>>;
  /** The Market's food settings; `readable` false: "off" is only a guess. */
  readonly display: (
    context: CallContext,
  ) => Promise<{ readonly buyerDisplay: boolean; readonly readable: boolean }>;
}

/**
 * The saved profile a plan uses, from what customers answered. A profile the buyer did not agree
 * to use for a basket is an error, never null: null means "nothing saved", and the plan would
 * then ignore a saved allergy.
 */
export function profileForBasket(
  kept: OwnFoodPreferences,
): Result<SavedFoodProfile | null, { readonly code: 'consent-outdated' }> {
  switch (kept.status) {
    case 'none':
      return ok(null);
    case 'saved':
      return ok({ allergens: kept.allergens, diets: kept.diets });
    case 'consent-outdated':
      return err({ code: 'consent-outdated' });
  }
}

/** No food reads wired: every answer is the closed one. */
const CLOSED_FOOD: FoodReads = Object.freeze({
  dietFacts: () => Promise.resolve(err({ code: 'unavailable' })),
  profile: () => Promise.resolve(err({ code: 'unavailable' })),
  display: () => Promise.resolve({ buyerDisplay: false, readable: false }),
});

/** How many results of one line the planner looks at (the storefront search's own order). */
export const CANDIDATES_PER_LINE = 6;

/**
 * {@link BasketSources} on the READ facade of `search` (one storefront search per line) and on
 * the Market's cart mode as `settings` publishes it. Prices are pricing's, read by search.
 */
export class FacadeBasketSources implements BasketSources {
  constructor(
    private readonly search: SearchAssistantFacade,
    private readonly readCartMode: (context: CallContext) => Promise<CartMode>,
    private readonly readUnits: (
      context: CallContext,
      offerId: string,
    ) => Promise<Result<readonly SellUnit[], unknown>>,
    private readonly food: FoodReads = CLOSED_FOOD,
  ) {}

  async dietFacts(
    context: CallContext,
    offerIds: readonly string[],
  ): Promise<Result<ReadonlyMap<string, DietFacts>, { readonly code: 'unavailable' }>> {
    const distinct = [...new Set(offerIds)];
    const out = new Map<string, DietFacts>();
    try {
      for (let at = 0; at < distinct.length; at += DIET_FACTS_BATCH) {
        const read = await this.food.dietFacts(context, distinct.slice(at, at + DIET_FACTS_BATCH));
        // No partial answer: one failed batch fails the whole read.
        if (!read.ok) return err({ code: 'unavailable' });
        for (const [offerId, facts] of read.value) out.set(offerId, facts);
      }
    } catch {
      return err({ code: 'unavailable' });
    }
    return ok(out);
  }

  async foodProfile(
    context: CallContext,
  ): Promise<Result<SavedFoodProfile | null, FoodProfileFailure>> {
    try {
      const read = await this.food.profile(context);
      if (read.ok) return ok(read.value);
      return err({
        code: read.error.code === 'consent-outdated' ? 'consent-outdated' : 'unavailable',
      });
    } catch {
      return err({ code: 'unavailable' });
    }
  }

  async foodDisplay(context: CallContext): Promise<boolean | 'unknown'> {
    try {
      const { buyerDisplay, readable } = await this.food.display(context);
      return readable === true ? buyerDisplay === true : 'unknown';
    } catch {
      return 'unknown';
    }
  }

  async units(
    context: CallContext,
    offerId: string,
  ): Promise<Result<readonly SellUnit[], { readonly code: 'unavailable' }>> {
    try {
      const read = await this.readUnits(context, offerId);
      return read.ok ? ok(read.value) : err({ code: 'unavailable' });
    } catch {
      return err({ code: 'unavailable' });
    }
  }

  async candidates(
    context: CallContext,
    text: string,
  ): Promise<Result<readonly BasketCandidate[], { readonly code: 'unavailable' }>> {
    const found = await this.search.searchProducts(context, {
      text,
      categoryId: null,
      limit: CANDIDATES_PER_LINE,
    });
    if (!found.ok) {
      // A line the search refuses (for example, too short) has no result; a failed read is an error.
      return found.error.code === 'validation.failed' ? ok([]) : err({ code: 'unavailable' });
    }
    return ok(
      found.value.map((item) => ({
        offerId: item.offerId,
        productId: item.productId,
        sellerId: item.sellerId,
        sellerName: item.sellerName,
        name: item.name,
        price: item.price,
        priceFrom: item.priceFrom,
        taxInclusive: item.taxInclusive,
        regularPrice: item.regularPrice,
      })),
    );
  }

  async cartMode(context: CallContext): Promise<CartMode> {
    try {
      return await this.readCartMode(context);
    } catch {
      return 'multi-store';
    }
  }
}

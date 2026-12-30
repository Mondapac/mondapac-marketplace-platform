import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { SellUnit } from '../../domain/basket-units';
import type { BasketCandidate, CartMode } from '../../domain/plan-basket';
import type { DietFacts, SavedFoodProfile } from '../../domain/diet-constraint';

export interface FoodProfileFailure {
  readonly code: 'unavailable' | 'consent-outdated';
}

/**
 * What the basket planner reads from the other modules, through their facades and with the
 * buyer's own `CallContext` (ADR-0019 R3). A read that fails is an error, never "nothing found":
 * the planner would otherwise tell the buyer a product does not exist.
 */
export interface BasketSources {
  /** The products the buyer's own storefront search shows for one line, best match first. */
  candidates(
    context: CallContext,
    text: string,
  ): Promise<Result<readonly BasketCandidate[], { readonly code: 'unavailable' }>>;
  /**
   * The sell units of one Offer, as the cart's add would take them now. An error here does not
   * fail a plan: the line then has no unit and the storefront does not add it from the card.
   */
  units(
    context: CallContext,
    offerId: string,
  ): Promise<Result<readonly SellUnit[], { readonly code: 'unavailable' }>>;
  /** The Market's cart mode; `multi-store` when it cannot be read (the cart enforces its own). */
  cartMode(context: CallContext): Promise<CartMode>;
  /**
   * The recorded diet facts of the Offers (catalog's `dietFacts`), at most 200 per call. Fail
   * closed: any doubt is an error and the plan fails; an Offer absent from the map is "not
   * recorded".
   */
  dietFacts(
    context: CallContext,
    offerIds: readonly string[],
  ): Promise<Result<ReadonlyMap<string, DietFacts>, { readonly code: 'unavailable' }>>;
  /**
   * The signed-in buyer's own saved food preferences (DA5, kept with consent); null when none are
   * saved. An error when they cannot be read: the plan then fails (it cannot check, never "none").
   * `consent-outdated`: some are saved, but the buyer agreed to a text that does not name a basket;
   * the plan fails and the buyer is asked to agree again. Only for an authenticated buyer; a guest
   * has none.
   */
  foodProfile(context: CallContext): Promise<Result<SavedFoodProfile | null, FoodProfileFailure>>;
  /**
   * Whether the Market shows food facts to buyers (`food-buyer-display`); `unknown` when it cannot
   * be read: a signed-in buyer's plan then fails, because a saved allergy may be left out of it.
   */
  foodDisplay(context: CallContext): Promise<boolean | 'unknown'>;
}

export const BASKET_SOURCES = Symbol('BASKET_SOURCES');

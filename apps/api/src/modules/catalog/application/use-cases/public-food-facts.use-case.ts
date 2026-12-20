import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OfferDietFacts } from '../../contracts/catalog.facade';
import { foodPanelOf, type FoodPanel } from '../../domain/food-panel';
import { parseOfferIds } from '../offers/offer-sell-units-request';
import {
  readDietFactsWithSources,
  type DietFactsDependencies,
  type DietFactsFailure,
} from '../diet-facts/diet-facts-read';
import type { FoodBuyerDisplayReader } from '../ports/diet-facts';

/** The most Offers one buyer read asks: a product page's sellers, or a cart's lines. */
export const MAX_PUBLIC_FOOD_FACTS_OFFERS = 50;

export interface PublicFoodFactsDependencies extends DietFactsDependencies {
  readonly foodBuyerDisplay: FoodBuyerDisplayReader;
}

export interface PublicFoodFactsInput {
  readonly offerIds: readonly string[];
}

export interface PublicOfferFoodFacts {
  readonly offerId: Id<'Offer'>;
  readonly productId: Id<'Product'>;
  readonly facts: OfferDietFacts;
}

export interface PublicProductFoodPanel {
  readonly productId: Id<'Product'>;
  readonly panel: FoodPanel;
}

export type PublicFoodFactsAnswer =
  | { readonly shown: false }
  | {
      readonly shown: true;
      /** One per published Offer asked, in no set order; unknown or unpublished ones are absent. */
      readonly offers: readonly PublicOfferFoodFacts[];
      /** One per product of those Offers that holds a panel (rows or ingredients). */
      readonly products: readonly PublicProductFoodPanel[];
    };

/** `validation.failed`, `batch.too-large` (over 50) or `catalog.unavailable` (fail closed). */
export type PublicFoodFactsFailure = DietFactsFailure;

/**
 * `catalog.public-food-facts` (diet and allergen plan section 9, DA4): what the buyer site shows
 * of the diet and allergen facts of some Offers, for the product page's Food and nutrition section
 * and the cart's allergy warning. Rule `anonymous`. The Market's buyer display switch is read
 * first: off (or unreadable) answers `shown: false` and reads nothing else. On, the facts are
 * `dietFacts` (restrictive always, permissive after review, fail closed) and the panel is the
 * label's rows and ingredients of each product's published revision.
 */
export class PublicFoodFactsQuery extends UseCase<
  PublicFoodFactsInput,
  PublicFoodFactsAnswer,
  PublicFoodFactsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.public-food-facts',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicFoodFactsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PublicFoodFactsInput,
  ): Promise<Result<PublicFoodFactsAnswer, PublicFoodFactsFailure>> {
    if (Array.isArray(input.offerIds) && input.offerIds.length > MAX_PUBLIC_FOOD_FACTS_OFFERS) {
      return err({ code: 'batch.too-large' });
    }
    // The request is checked whole first, whatever the switch says.
    const ids = parseOfferIds(input.offerIds);
    if (!ids.ok) return ids;
    if (!(await this.shown(context))) return ok({ shown: false });
    const read = await readDietFactsWithSources(this.deps, context, input);
    if (!read.ok) return read;
    const offers: PublicOfferFoodFacts[] = [];
    const products = new Map<Id<'Product'>, PublicProductFoodPanel>();
    for (const source of read.value.sources) {
      const facts = read.value.facts.get(source.offerId);
      if (facts === undefined) continue;
      offers.push({ offerId: source.offerId, productId: source.productId, facts });
      if (products.has(source.productId)) continue;
      const panel = foodPanelOf(source.attributeValues);
      if (panel !== null) products.set(source.productId, { productId: source.productId, panel });
    }
    return ok({ shown: true, offers, products: [...products.values()] });
  }

  /** The switch; a throw is off (fail closed), whatever the adapter does. */
  private async shown(context: CallContext): Promise<boolean> {
    try {
      return (await this.deps.foodBuyerDisplay.shown(context)) === true;
    } catch {
      return false;
    }
  }
}

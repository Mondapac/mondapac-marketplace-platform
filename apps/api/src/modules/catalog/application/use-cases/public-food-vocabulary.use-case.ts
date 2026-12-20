import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { FOOD_FACTS_FIELDS } from '../../domain/food-facts';
import { buildFoodVocabulary, type FoodVocabulary } from '../../domain/food-vocabulary';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { FoodVocabularyReader } from '../ports/food-vocabulary.reader';

export interface PublicFoodVocabularyDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly foodVocabulary: FoodVocabularyReader;
  readonly policy: CatalogMarketPolicy;
}

export interface PublicFoodVocabularyInput {
  /** The buyer's language; one the Market does not support falls back to its default. */
  readonly locale?: string;
}

export type PublicFoodVocabularyAnswer = FoodVocabulary;

export type PublicFoodVocabularyFailure = { readonly code: 'catalog.food-vocabulary-unavailable' };

/**
 * `catalog.public-food-vocabulary` (diet and allergen plan, DA5): the allergens, allergen groups
 * and diets a buyer may pick for their food preferences, in the Market's order and the buyer's
 * language (see `domain/food-vocabulary.ts`). Rule `anonymous`: published attribute options only,
 * nothing about a product, seller or buyer. One read-only unit.
 */
export class PublicFoodVocabularyQuery extends UseCase<
  PublicFoodVocabularyInput,
  PublicFoodVocabularyAnswer,
  PublicFoodVocabularyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.public-food-vocabulary',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicFoodVocabularyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PublicFoodVocabularyInput,
  ): Promise<Result<PublicFoodVocabularyAnswer, PublicFoodVocabularyFailure>> {
    const { market } = context;
    const locales = this.deps.policy.locales(market);
    const locale =
      input.locale !== undefined && locales.supported.includes(input.locale)
        ? input.locale
        : locales.default;
    const codes = [FOOD_FACTS_FIELDS.contains, FOOD_FACTS_FIELDS.diet];
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.foodVocabulary.publishedOptions(market, codes)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'catalog.food-vocabulary-unavailable' });
    return ok(
      buildFoodVocabulary({
        contains: read.value.get(FOOD_FACTS_FIELDS.contains) ?? null,
        diet: read.value.get(FOOD_FACTS_FIELDS.diet) ?? null,
        locale,
        defaultLocale: locales.default,
      }),
    );
  }
}

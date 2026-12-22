import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import { effectivePreset } from '../../domain/category-allergen-preset';
import { categoryIdOf, invalid, type ValidationFailure } from '../categories/category-admin-views';
import type { CategoryAllergenPresetDependencies } from '../categories/category-allergen-presets';

/** The most categories one read may ask about (a product holds at most a few). */
export const OWN_PRESETS_MAX_CATEGORIES = 10;

export interface OwnCategoryAllergenPresetsInput {
  readonly [key: string]: unknown;
}

/** The preset one asked category starts from, and the category that carries it. */
export interface OwnCategoryAllergenPreset {
  readonly categoryId: string;
  readonly sourceCategoryId: string;
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
}

export interface OwnCategoryAllergenPresetsView {
  readonly presets: readonly OwnCategoryAllergenPreset[];
}

export type OwnCategoryAllergenPresetsFailure =
  ValidationFailure | { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

/**
 * `catalog.own-category-allergen-presets` (diet and allergen DA3 part 5b): the allergen preset the
 * Food facts card of the seller's product form may offer for the categories the product is in:
 * for each asked category its own preset, else the nearest ancestor's, with the codes the Market
 * still offers. A category with none, an unknown one, or one of another Market is left out. Codes
 * only, read-only; the seller chooses whether to apply it and checks it against the pack label.
 * Rule: `catalog.own-product.edit`.
 */
export class OwnCategoryAllergenPresets extends UseCase<
  OwnCategoryAllergenPresetsInput,
  OwnCategoryAllergenPresetsView,
  OwnCategoryAllergenPresetsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-category-allergen-presets',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryAllergenPresetDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OwnCategoryAllergenPresetsInput,
  ): Promise<Result<OwnCategoryAllergenPresetsView, OwnCategoryAllergenPresetsFailure>> {
    const keys = Object.keys(input);
    if (keys.some((key) => key !== 'categoryIds')) return invalid('body', 'unknown');
    const raw = input['categoryIds'];
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > OWN_PRESETS_MAX_CATEGORIES) {
      return invalid('categoryIds', 'type');
    }
    const asked: Id<'Category'>[] = [];
    for (const item of raw as unknown[]) {
      const id = categoryIdOf(item);
      if (!id.ok) return invalid('categoryIds', 'value');
      if (!asked.includes(id.value)) asked.push(id.value);
    }
    const { market } = context;
    const { deps } = this;
    try {
      return await deps.unitOfWork.run<
        OwnCategoryAllergenPresetsView,
        OwnCategoryAllergenPresetsFailure
      >(
        market,
        async () => {
          const chains = await deps.presets.chainsOf(market, asked);
          const rows = await deps.presets.rowsOf(market, [
            ...new Set(chains.flatMap((entry) => entry.chain)),
          ]);
          const offered = await deps.dietFactsReader.offeredAllergens(market);
          const presets = chains.flatMap((entry) => {
            const preset = effectivePreset(entry.chain, rows, offered);
            return preset === null
              ? []
              : [
                  {
                    categoryId: entry.id as string,
                    sourceCategoryId: preset.categoryId as string,
                    contains: preset.contains,
                    mayContain: preset.mayContain,
                  },
                ];
          });
          return ok({ presets });
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}

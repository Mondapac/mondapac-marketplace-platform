import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TREE_EDIT } from '../../contracts/permissions';
import { PlatformCategoryAllergenPresetChangedAudit } from '../../domain/audit';
import { presetOf } from '../../domain/category-allergen-preset';
import { isEditable } from '../../domain/category-edit';
import { categoryIdOf, closedInput, editorAccountOf } from '../categories/category-editor';
import {
  viewFrom,
  type CategoryAllergenPresetDependencies,
  type CategoryAllergenPresetFailure,
  type CategoryAllergenPresetView,
} from '../categories/category-allergen-presets';

export interface CategoryAllergenPresetSetInput {
  readonly [key: string]: unknown;
}

/**
 * `platform-category.set-allergen-preset` (diet and allergen DA3 part 5b): an admin makes the
 * allergen preset of an active or hidden category exactly the two lists sent (Contains and May
 * contain, allergen codes of the Market's active list, none in both); two empty lists clear it. A
 * preset is only a starting point offered to the seller of a product in the category: it never
 * says "None", a diet or "statement complete", and is never applied by itself. One unit writes the
 * rows and records `catalog.platform-category.allergen-preset-changed`; a set that changes nothing
 * writes no audit entry. The category tree is not changed (no category or tree version). Rule: the
 * key `catalog.category-tree.edit`; refused in an acting-as session.
 */
export class CategoryAllergenPresetSet extends UseCase<
  CategoryAllergenPresetSetInput,
  CategoryAllergenPresetView,
  CategoryAllergenPresetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-allergen-preset-set',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryAllergenPresetDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CategoryAllergenPresetSetInput,
  ): Promise<Result<CategoryAllergenPresetView, CategoryAllergenPresetFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['categoryId', 'contains', 'mayContain']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const { market } = context;
    const { deps } = this;
    try {
      return await deps.unitOfWork.run<CategoryAllergenPresetView, CategoryAllergenPresetFailure>(
        market,
        async () => {
          const found = await deps.presets.chainOf(market, id.value);
          if (found === null) return err({ code: 'category.not-found' } as const);
          if (!isEditable(found.status)) return err({ code: 'category.not-editable' } as const);
          const offered = await deps.dietFactsReader.offeredAllergens(market);
          const preset = presetOf(body.value['contains'], body.value['mayContain'], offered);
          if (!preset.ok) return preset;
          const before = await deps.presets.replace(
            market,
            id.value,
            preset.value,
            accountId,
            deps.clock.now(),
          );
          const sameSet = (a: readonly string[], b: readonly string[]) =>
            a.length === b.length && a.every((code) => b.includes(code));
          const same =
            sameSet(before.contains, preset.value.contains) &&
            sameSet(before.mayContain, preset.value.mayContain);
          if (!same) {
            await deps.audit.record(
              context,
              PlatformCategoryAllergenPresetChangedAudit.entry(id.value, {
                before: {
                  containsCount: before.contains.length,
                  mayContainCount: before.mayContain.length,
                },
                after: {
                  containsCount: preset.value.contains.length,
                  mayContainCount: preset.value.mayContain.length,
                },
              }),
            );
          }
          const rows = await deps.presets.rowsOf(market, found.chain);
          return ok(viewFrom(id.value, offered, rows, found.chain));
        },
        // Two admins setting one category at once must not merge into a preset neither chose.
        { isolation: 'serializable' },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}

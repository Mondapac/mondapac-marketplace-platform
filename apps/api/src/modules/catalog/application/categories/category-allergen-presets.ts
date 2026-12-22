import { ALLERGEN_GROUPS, type Clock, type Id } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  effectivePreset,
  presetOfRows,
  type AllergenPreset,
  type AllergenPresetRow,
} from '../../domain/category-allergen-preset';
import type { DietFactsReader } from '../ports/diet-facts';
import type { CategoryAllergenPresetStore } from '../ports/category-allergen-preset.store';
import type { CategoryWriteFailure } from './category-editor';

/** The dependencies of the category allergen preset use cases (diet and allergen DA3 part 5b). */
export interface CategoryAllergenPresetDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly presets: CategoryAllergenPresetStore;
  /** The Market's allergen list in its order (the active options of "Contains"). */
  readonly dietFactsReader: Pick<DietFactsReader, 'offeredAllergens'>;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

export type CategoryAllergenPresetFailure = CategoryWriteFailure;

/** What the admin page shows for one category. */
export interface CategoryAllergenPresetView {
  readonly categoryId: string;
  /** The Market's allergen codes a preset may name, in the Market's order. */
  readonly offered: readonly string[];
  /**
   * The shortcut groups the panel may offer (Tree nuts), each with the members the Market offers,
   * in the Market's order. A group is never stored: each member is saved by its own code. A group
   * with no member offered is left out.
   */
  readonly groups: Readonly<Record<string, readonly string[]>>;
  /** The preset the category holds itself (empty lists: none). */
  readonly own: AllergenPreset;
  /** The preset a product here starts from: own, else the nearest ancestor's; null: none. */
  readonly effective:
    (AllergenPreset & { readonly categoryId: string; readonly inherited: boolean }) | null;
}

/** The allergen groups cut to the Market's list: only the members it offers, in its order. */
export function groupsOf(offered: readonly string[]): Readonly<Record<string, readonly string[]>> {
  const out: Record<string, readonly string[]> = {};
  for (const [group, members] of Object.entries(ALLERGEN_GROUPS)) {
    const offeredMembers = offered.filter((code) => members.includes(code));
    if (offeredMembers.length > 0) out[group] = offeredMembers;
  }
  return out;
}

export function viewOf(
  categoryId: Id<'Category'>,
  offered: readonly string[],
  rows: readonly AllergenPresetRow[],
): CategoryAllergenPresetView {
  return viewFrom(categoryId, offered, rows, [categoryId]);
}

/** The view of a category whose chain is known: `chain` lists it first, then its ancestors. */
export function viewFrom(
  categoryId: Id<'Category'>,
  offered: readonly string[],
  rows: readonly AllergenPresetRow[],
  chain: readonly Id<'Category'>[],
): CategoryAllergenPresetView {
  const own = presetOfRows(rows.filter((row) => row.categoryId === categoryId));
  const effective = effectivePreset(chain, rows, offered);
  return {
    categoryId,
    offered,
    groups: groupsOf(offered),
    // Codes the Market no longer offers are kept out of the page: an admin sees what a seller sees.
    own: {
      contains: offered.filter((code) => own.contains.includes(code)),
      mayContain: offered.filter((code) => own.mayContain.includes(code)),
    },
    effective:
      effective === null
        ? null
        : {
            categoryId: effective.categoryId,
            contains: effective.contains,
            mayContain: effective.mayContain,
            inherited: effective.categoryId !== categoryId,
          },
  };
}

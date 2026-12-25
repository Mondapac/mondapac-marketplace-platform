import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import {
  readPicker,
  type CategoryPickerAnswer,
  type CategoryPickerDependencies,
  type CategoryPickerFailure,
} from '../categories/category-picker-read';
import type { SellerDraftingReader } from '../ports/seller-drafting.reader';
import type { SellerCategoryScope } from '../business-activities/allowed-category-ids';

export interface OwnCategoryPickerDependencies extends CategoryPickerDependencies {
  /** The seller's activity scope: only categories inside it are offered. */
  readonly sellerCategories: Pick<
    SellerCategoryScope,
    'allowedCategoryIdsForSeller' | 'requestedCategoryIdsForSeller'
  >;
  /** Whether the seller drafts before approval: its scope is then the activities it asked for. */
  readonly drafting: SellerDraftingReader;
}

/**
 * `own-product.category-picker` (categories package C5a): the choices of the seller product
 * form's "Categories and tax" card. Levels 3 and 4 only, children first and the level-3 node
 * itself as "General" when it has children; hidden nodes (and anything under one) are not
 * offered to a seller. Only the categories of the seller's business activities are offered
 * (`allowedCategoryIdsForSeller`); a seller whose activities allow none gets no choice and the
 * notice `no-activity`, and a scope that cannot be read is `catalog.categories-unavailable` (fail
 * closed, never the whole tree). A seller that drafts before approval has no assigned activity yet,
 * so it is offered the categories of the activities it asked for (ADR-0071 decision 2, point 6);
 * the submit checks the approved ones. Rule: the key `catalog.own-product.edit`, as the form that uses it.
 */
export class OwnCategoryPicker extends UseCase<
  Record<string, never>,
  CategoryPickerAnswer,
  CategoryPickerFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-category-picker',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnCategoryPickerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<CategoryPickerAnswer, CategoryPickerFailure>> {
    const { actor } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'seller' ||
      actor.sellerId === null
    ) {
      return err({ code: 'access.denied' });
    }
    // Asked before the picker's unit: the scope opens units of its own (units do not nest).
    const { drafting, sellerCategories } = this.deps;
    const allowed =
      (await drafting.draftingEligibility(context)) === 'drafting'
        ? await sellerCategories.requestedCategoryIdsForSeller(context, actor.sellerId)
        : await sellerCategories.allowedCategoryIdsForSeller(context, actor.sellerId);
    if (!allowed.ok) return err({ code: 'catalog.categories-unavailable' });
    return readPicker(this.deps, context, false, allowed.value);
  }
}

export type { CategoryPickerAnswer, CategoryPickerFailure };

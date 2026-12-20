import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import {
  readFoodLabel,
  type LabelReadDependencies,
  type LabelReadFailure,
  type LabelReadResult,
} from '../ai/label-read.flow';

export type { LabelReadResult } from '../ai/label-read.flow';
/**
 * `catalog.own-food-label-read` (diet and allergen plan 8b, decision T8; DA2 part 5; ADR-0061): a
 * seller gives a photo of a food pack's label and gets a draft of the Food facts card (allergens
 * the label names, the "may contain" line, the ingredients, the nutrition table per 100 g or
 * 100 mL, the serving size) to check. Nothing is stored or changed (R4): the form keeps a value only
 * when the seller saves it. The photo, the answer and the draft are not stored or logged.
 * Rule: `catalog.own-product.edit`; an acting-as session gets no AI (ADR-0019 R3).
 */
export class OwnFoodLabelRead extends UseCase<
  { readonly body?: unknown },
  LabelReadResult,
  LabelReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-food-label-read',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LabelReadDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly body?: unknown },
  ): Promise<Result<LabelReadResult, LabelReadFailure>> {
    return readFoodLabel(this.deps, context, input?.body);
  }
}

import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import {
  labelReadStatus,
  type LabelReadDependencies,
  type LabelReadFailure,
  type LabelReadStatus,
} from '../ai/label-read.flow';

export type { LabelReadStatus } from '../ai/label-read.flow';
/**
 * `catalog.own-food-label-read-status` (diet and allergen plan 8b, DA2 part 5): whether "Read from
 * label photo" is offered to this seller now: the Market's method switch, the AI emergency stop,
 * the capability's switch, and the gateway's answer for the seller (the seller's own AI switch, a
 * model, the caps). Rule: `catalog.own-product.edit`; an acting-as session gets no AI (ADR-0019 R3).
 */
export class OwnFoodLabelReadStatus extends UseCase<
  Record<string, never>,
  LabelReadStatus,
  LabelReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-food-label-read-status',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LabelReadDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<LabelReadStatus, LabelReadFailure>> {
    return labelReadStatus(this.deps, context);
  }
}

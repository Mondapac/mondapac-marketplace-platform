import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  followCategoryMoves,
  type CategoryMoveDependencies,
  type CategoryMovesFollowed,
} from '../category-move-flow';

/** `commission-payouts.follow-category-moves`: the commission of products that were moved (job). */
export class FollowCategoryMoves extends UseCase<
  Record<string, never>,
  CategoryMovesFollowed,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.follow-category-moves',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryMoveDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return followCategoryMoves(this.deps, context);
  }
}

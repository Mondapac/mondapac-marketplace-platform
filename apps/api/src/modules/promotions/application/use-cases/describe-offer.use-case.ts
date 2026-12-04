import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PublicOffer } from '../../contracts/promotions.facade';
import type { PromotionsFailure } from '../failures';
import { describeOffer } from '../offer-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.describe-offer`: the public facts of one offer a page advertises (the storefront
 * popup): the first-order discount, or one platform promotion of a plain discount type. Never a
 * budget, a code or a seller. The system reads them; a page never states them. Anonymous: a
 * visitor with no session sees the popup.
 */
export class DescribeOffer extends UseCase<unknown, PublicOffer | null, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.describe-offer',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: unknown,
  ): Promise<Result<PublicOffer | null, PromotionsFailure>> {
    return describeOffer(this.deps, context, input);
  }
}

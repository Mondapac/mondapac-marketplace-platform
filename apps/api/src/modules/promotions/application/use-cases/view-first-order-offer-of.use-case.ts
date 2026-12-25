import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { firstOrderOfferOf } from '../customer-messages-flow';
import type { MyFirstOrder } from '../my-rewards-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = Parameters<typeof firstOrderOfferOf>[2];

/** `promotions.view-first-order-offer-of`: the first-order discount while an order of this customer would get it. Rule `system`: the automatic emails of notifications are sent by a job. Not exposed over HTTP. */
export class ViewFirstOrderOfferOf extends UseCase<Input, MyFirstOrder | null, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-first-order-offer-of',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<MyFirstOrder | null, PromotionsFailure>> {
    return firstOrderOfferOf(this.deps, context, input);
  }
}

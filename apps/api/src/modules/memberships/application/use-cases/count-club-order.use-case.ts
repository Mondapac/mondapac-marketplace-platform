import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CountingDependencies } from '../counting/counting-dependencies';
import { countSellerOrder, type CountingFailure } from '../counting/counting-flow';

interface CountClubOrderInput {
  readonly orderId: string;
  readonly sellerOrderId: string;
}

/**
 * `memberships.count-club-order`: a seller order was delivered (a collected pickup too) or a refund
 * of it succeeded, so its counted row is written again from the orders. Rule `system`. Safe to run
 * twice and in any order.
 */
export class CountClubOrder extends UseCase<
  CountClubOrderInput,
  { readonly outcome: 'counted' | 'not-countable' },
  CountingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.count-club-order',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CountingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CountClubOrderInput,
  ): Promise<Result<{ readonly outcome: 'counted' | 'not-countable' }, CountingFailure>> {
    if (typeof input?.orderId !== 'string' || typeof input.sellerOrderId !== 'string') {
      return err({ code: 'validation.failed' });
    }
    return countSellerOrder(this.deps, context, input);
  }
}

import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PurchasePointsDependencies } from '../loyalty-dependencies';
import type { LoyaltyFailure } from '../loyalty-failure';
import type { GiveOutcome } from '../points-ledger';
import { earnForOrder } from '../purchase-points';

/**
 * `loyalty.earn-order-points`: the points of a paid order (marketing PR 6.1). Rule `system`: an event or
 * the sweep names the order; who bought what comes from ordering. Safe to repeat. Throws when an
 * answer is missing, so the delivery is tried again.
 */
export class EarnOrderPoints extends UseCase<
  { readonly orderId: Id<'Order'> },
  { readonly outcome: GiveOutcome },
  LoyaltyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.earn-order-points',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurchasePointsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly orderId: Id<'Order'> },
  ): Promise<Result<{ readonly outcome: GiveOutcome }, LoyaltyFailure>> {
    if (!parseId(input?.orderId).ok) return err({ code: 'validation.failed' });
    return ok({ outcome: await earnForOrder(this.deps, context, input.orderId) });
  }
}

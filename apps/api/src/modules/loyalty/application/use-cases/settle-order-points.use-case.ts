import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PurchasePointsDependencies } from '../loyalty-dependencies';
import type { LoyaltyFailure } from '../loyalty-failure';
import type { SettleOutcome } from '../points-ledger';
import { settleForPart } from '../purchase-points';

/**
 * `loyalty.settle-order-points`: one seller's part after a refund or a lost dispute, or when its refund
 * window ends (marketing PR 6.1). Rule `system`. Safe to repeat and to run late: it reads how the
 * order is now. A part that never earned is `unknown-part`.
 */
export class SettleOrderPoints extends UseCase<
  { readonly sellerOrderId: Id<'SellerOrder'> },
  { readonly outcome: SettleOutcome },
  LoyaltyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.settle-order-points',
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
    input: { readonly sellerOrderId: Id<'SellerOrder'> },
  ): Promise<Result<{ readonly outcome: SettleOutcome }, LoyaltyFailure>> {
    if (!parseId(input?.sellerOrderId).ok) return err({ code: 'validation.failed' });
    return ok({ outcome: await settleForPart(this.deps, context, input.sellerOrderId) });
  }
}

import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CommissionPayoutsFailure, SellerOrderPayoutAnchor } from '../../contracts';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { releaseOf } from '../release-facts';

/**
 * `commission-payouts.seller-order-payout-anchor`: when a delivered seller order's money is released
 * to the seller, for promotions' cashback (customers phase 4c), which waits for it. Rule `system`.
 * Answered only for a seller order the ledger holds, by the seller the ledger names, so a cashback
 * the seller funds is debited from a seller order that can take it (Hassan M-1);
 * `commission-payouts.not-anchored` otherwise, and while its delivery is not anchored yet. Also says
 * whether a payout hold covers the seller order now and whether a chargeback took its money, so a
 * cashback is not paid while the seller's money is frozen or after it was lost (Hassan M-2).
 */
export class SellerOrderPayoutAnchorQuery extends UseCase<
  Id<'SellerOrder'>,
  SellerOrderPayoutAnchor,
  CommissionPayoutsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.seller-order-payout-anchor',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Id<'SellerOrder'>,
  ): Promise<Result<SellerOrderPayoutAnchor, CommissionPayoutsFailure>> {
    const sellerOrderId = typeof input === 'string' ? parseId<'SellerOrder'>(input) : null;
    if (sellerOrderId === null || !sellerOrderId.ok) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<SellerOrderPayoutAnchor, CommissionPayoutsFailure>(
      context.market,
      async () => {
        const release = await releaseOf(this.deps, context.market, sellerOrderId.value);
        if (release === null || release.anchor === null) {
          return err({ code: 'commission-payouts.not-anchored' } as const);
        }
        const { anchor, onHold, disputeLost } = release;
        return ok({
          orderId: anchor.orderId,
          sellerOrderId: anchor.sellerOrderId,
          sellerId: anchor.sellerId,
          eligibleAt: anchor.eligibleAt,
          onHold,
          disputeLost,
        });
      },
      { readOnly: true },
    );
  }
}

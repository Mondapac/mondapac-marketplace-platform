import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerOrderRelease, SellerOrderReleaseFailure } from '../../contracts';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { releaseOf } from '../release-facts';

/**
 * `commission-payouts.seller-order-release`: how far a paid seller order's money is, for the points
 * of a purchase (marketing PR 6.1), which become final with it. Rule `system`. Unlike
 * `commission-payouts.seller-order-payout-anchor`, an order not delivered yet is a normal answer, and
 * its lost chargeback is told as well.
 */
export class SellerOrderReleaseQuery extends UseCase<
  Id<'SellerOrder'>,
  SellerOrderRelease,
  SellerOrderReleaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.seller-order-release',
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
  ): Promise<Result<SellerOrderRelease, SellerOrderReleaseFailure>> {
    const id = typeof input === 'string' ? parseId<'SellerOrder'>(input) : null;
    if (id === null || !id.ok) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<SellerOrderRelease, SellerOrderReleaseFailure>(
      context.market,
      async () => {
        const release = await releaseOf(this.deps, context.market, id.value);
        return ok({
          eligibleAt: release?.anchor?.eligibleAt ?? null,
          onHold: release?.onHold ?? false,
          disputeLost: release?.disputeLost ?? false,
        });
      },
      { readOnly: true },
    );
  }
}

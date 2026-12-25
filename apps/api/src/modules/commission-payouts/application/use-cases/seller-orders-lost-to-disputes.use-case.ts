import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerOrderReleaseFailure } from '../../contracts';
import type { DisputeDependencies } from '../dispute-dependencies';

/** The most seller orders one read answers. */
export const MAX_LOST_SELLER_ORDERS = 1000;

/**
 * `commission-payouts.seller-orders-lost-to-disputes`: the seller orders a lost chargeback was
 * decided on since an instant, the newest first, for the points program's sweep (marketing PR 6.1).
 * Rule `system`. Ids only.
 */
export class SellerOrdersLostToDisputes extends UseCase<
  { readonly since: Temporal.Instant },
  readonly Id<'SellerOrder'>[],
  SellerOrderReleaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.seller-orders-lost-to-disputes',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DisputeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly since: Temporal.Instant },
  ): Promise<Result<readonly Id<'SellerOrder'>[], SellerOrderReleaseFailure>> {
    if (typeof input?.since?.epochMilliseconds !== 'number') {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<readonly Id<'SellerOrder'>[], SellerOrderReleaseFailure>(
      context.market,
      async () =>
        ok(
          await this.deps.disputes.sellerOrdersDecidedSince(
            context.market,
            input.since,
            MAX_LOST_SELLER_ORDERS,
          ),
        ),
      { readOnly: true },
    );
  }
}

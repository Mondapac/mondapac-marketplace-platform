import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ReferredCustomer } from '../../contracts/promotions-referral.facade';
import { checkoutCustomerOf } from '../caller';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { referredOf } from '../referral-flow';

/**
 * `promotions.read-own-referral`: who referred the signed-in customer, or null, for marketing's
 * source of the account (marketing plan PR 3.2). Rule `own-resources`; the account is the
 * session's. For the server only: the answer is never shown. Not exposed over HTTP.
 */
export class ReadOwnReferral extends UseCase<
  Record<string, never>,
  ReferredCustomer | null,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.read-own-referral',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ReferredCustomer | null, PromotionsFailure>> {
    const accountId = checkoutCustomerOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    return this.deps.unitOfWork.run<ReferredCustomer | null, PromotionsFailure>(
      context.market,
      async () => {
        const referral = await this.deps.referrals.findByReferee(context.market, accountId);
        return ok(referral === null ? null : referredOf(referral));
      },
      { readOnly: true },
    );
  }
}

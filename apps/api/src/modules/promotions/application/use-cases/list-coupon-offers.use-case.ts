import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CouponOffer, QuoteRequest } from '../../contracts/promotions.facade';
import { checkoutCustomerOf } from '../caller';
import { couponOffers } from '../coupon-offers-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.list-coupon-offers`: the signed-in customer's own coupons against their own cart, as
 * ordering's checkout summary asks under the customer's `CallContext` (rule `own-resources`,
 * customers only, never an acting-as session). As in `promotions.quote-own-discounts`, the caller
 * cannot choose the customer or make it a test order.
 *
 * In-process only: the prices and `orderCommission` come from the caller, so this use case must
 * never get a controller or an AI tool.
 */
export class ListCouponOffers extends UseCase<
  QuoteRequest,
  readonly CouponOffer[],
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-coupon-offers',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: QuoteRequest,
  ): Promise<Result<readonly CouponOffer[], PromotionsFailure>> {
    const customer = checkoutCustomerOf(context);
    if (customer === null) return Promise.resolve(err({ code: 'access.denied' }));
    const named = input?.customerAccountId;
    if (named !== undefined && named !== null && named !== customer) {
      return Promise.resolve(err({ code: 'access.denied' }));
    }
    if (input?.testMode !== false) {
      return Promise.resolve(
        err({ code: 'validation.failed', fields: [{ path: 'testMode', code: 'value' }] }),
      );
    }
    return couponOffers(this.deps, context, customer, input);
  }
}

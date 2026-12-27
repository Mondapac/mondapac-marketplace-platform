import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderPaymentFees } from '../../contracts/promotions-campaign.facade';
import type { PromotionsFailure } from '../failures';
import { settingsInForce } from '../market-switch';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.read-order-payment-fees`: what the cost checks count for a card payment, now. It asks no
 * key: the public price of a card payment is no secret, no route answers it, and the check of the shop
 * referrals (marketing) has its own key, which says nothing of the promotion rules.
 */
export class ReadOrderPaymentFees extends UseCase<
  void,
  OrderPaymentFees | null,
  Extract<PromotionsFailure, { readonly code: 'promotions.unavailable' }>
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.read-order-payment-fees',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<
    Result<
      OrderPaymentFees | null,
      Extract<PromotionsFailure, { readonly code: 'promotions.unavailable' }>
    >
  > {
    if (this.deps.policy.settings(context.market) === null) return ok(null);
    const settings = await settingsInForce(this.deps, context);
    if (settings === null) return err({ code: 'promotions.unavailable' });
    const margin = settings.referralOrderMargin;
    return ok(
      margin && {
        paymentFeeBps: margin.paymentFeeBps,
        paymentFeeFixedMinor: margin.paymentFeeFixedMinor,
      },
    );
  }
}

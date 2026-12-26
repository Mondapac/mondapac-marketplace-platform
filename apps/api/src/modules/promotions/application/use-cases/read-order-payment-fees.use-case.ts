import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_SETTINGS_VIEW } from '../../contracts/permissions';
import type { OrderPaymentFees } from '../../contracts/promotions-campaign.facade';
import type { PromotionsFailure } from '../failures';
import { settingsInForce } from '../market-switch';
import type { PromotionsDependencies } from '../promotions-dependencies';

/** `promotions.read-order-payment-fees`: what the cost checks count for a card payment, now. */
export class ReadOrderPaymentFees extends UseCase<
  void,
  OrderPaymentFees | null,
  Extract<PromotionsFailure, { readonly code: 'promotions.unavailable' }>
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.read-order-payment-fees',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_SETTINGS_VIEW.key] },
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

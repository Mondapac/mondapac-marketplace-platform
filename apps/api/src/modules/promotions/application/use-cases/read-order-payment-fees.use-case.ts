import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { OrderPaymentFees } from '../../contracts/promotions-campaign.facade';
import type { PromotionsFailure } from '../failures';
import { settingsInForce } from '../market-switch';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Failure = Extract<
  PromotionsFailure,
  { readonly code: 'access.denied' } | { readonly code: 'promotions.unavailable' }
>;

/**
 * `promotions.read-order-payment-fees`: what the cost checks count for a card payment, now. It asks no
 * key of an admin: no route answers it, and the check of the shop referrals (marketing) has its own key,
 * which says nothing of the promotion rules. Anybody else is refused.
 */
export class ReadOrderPaymentFees extends UseCase<void, OrderPaymentFees | null, Failure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.read-order-payment-fees',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<OrderPaymentFees | null, Failure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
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

import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { viewReceivedInvite, type ReceivedInviteView } from '../referral-flow';

export type { ReceivedInviteView };

/**
 * `promotions.view-received-invite`: the friend's invite the signed-in customer joined by, and
 * whether they may still enter a friend's code. Rule `own-resources` (customers only). It says
 * neither who invited them nor why an invite waits or ended.
 */
export class ViewReceivedInvite extends UseCase<
  Record<string, never>,
  ReceivedInviteView,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-received-invite',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<ReceivedInviteView, PromotionsFailure>> {
    return viewReceivedInvite(this.deps, context);
  }
}

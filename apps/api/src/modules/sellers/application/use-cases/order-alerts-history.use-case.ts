import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type {
  ChangeHistoryFailure,
  ChangeHistoryInput,
  ChangeHistoryPage,
  ChangeTrail,
} from '../../../../platform/audit/change-trail';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_SETTINGS_EDIT } from '../../contracts/permissions';
import { sellerActorOf } from '../draft/draft-support';
import { orderAlertsChanges } from '../store-settings/order-alerts';

export interface OrderAlertsHistoryDependencies {
  readonly trail: ChangeTrail;
}

/**
 * `order-alerts.history` (panel sound, phase 1): the changes of the shop's own Order alerts, newest
 * first, with the values before and after. A current member of the team by display name; Mondapac
 * staff and former members without one (PA 10, Hassan I4). Same key as saving them.
 */
export class OrderAlertsHistory extends UseCase<
  ChangeHistoryInput,
  ChangeHistoryPage,
  ChangeHistoryFailure | { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.order-alerts-history',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_SETTINGS_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderAlertsHistoryDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ChangeHistoryInput,
  ): Promise<Result<ChangeHistoryPage, ChangeHistoryFailure | { readonly code: 'access.denied' }>> {
    const owner = sellerActorOf(context);
    if (owner === null) return Promise.resolve(err({ code: 'access.denied' } as const));
    return this.deps.trail.history(context, orderAlertsChanges(owner.sellerId), input ?? {});
  }
}

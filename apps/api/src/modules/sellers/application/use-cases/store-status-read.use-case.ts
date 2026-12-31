import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { sellerActorOf } from '../draft/draft-support';
import { guarded } from '../store-settings/order-alerts';
import type { StoreHoursFailure, StoreHoursReadDependencies } from '../store-settings/store-hours';
import {
  readStoreNow,
  storeMarketRules,
  storeStatusView,
  type StoreStatusView,
} from '../store-settings/store-status';

export type { StoreStatusView };

/**
 * `store-status.read` (ADR-0064; seller panel upgrade PR 1.1): what the store is doing now, its busy
 * time or pause and its closing. Any member of an approved store: the status stands on every page
 * of the panel. The seller is `ActorContext.sellerId`.
 */
export class StoreStatusRead extends UseCase<
  Record<string, never>,
  StoreStatusView,
  StoreHoursFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-status-read',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreHoursReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<StoreStatusView, StoreHoursFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    return guarded(context, 'sellers.store-status-read.failed', async () => {
      const rules = await storeMarketRules(this.deps, context);
      if (rules === null) return err({ code: 'sellers.unavailable' });
      const now = this.deps.clock.now();
      return this.deps.unitOfWork.run<StoreStatusView, StoreHoursFailure>(
        context.market,
        async () => {
          const store = await readStoreNow(this.deps, context, owner.sellerId, now, rules);
          return store === null ? err({ code: 'sellers.unavailable' }) : ok(storeStatusView(store));
        },
        { readOnly: true },
      );
    });
  }
}

import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_STATUS_MANAGE } from '../../contracts/permissions';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import { parseClosingDates } from '../../domain/store-status';
import {
  reserveRateLimits,
  sellerActorOf,
  type AccessUnavailable,
  type RateLimitDependencies,
  type RequestThrottled,
} from '../draft/draft-support';
import type { DraftValidationFailed } from '../draft/draft-view';
import type { StoreOpenOrders } from '../ports/store-open-orders';
import { guarded } from '../store-settings/order-alerts';
import type { StoreHoursFailure, StoreHoursReadDependencies } from '../store-settings/store-hours';
import {
  closingOf,
  closingPlan,
  readStoreNow,
  storeMarketRules,
  type ClosingPlan,
  type StoreNow,
} from '../store-settings/store-status';

export interface StoreClosingDates {
  readonly firstDate?: unknown;
  readonly lastDate?: unknown;
}

export type StoreClosingPreviewFailure =
  StoreHoursFailure | DraftValidationFailed | RequestThrottled | AccessUnavailable;

export interface StoreClosingPreviewDependencies
  extends StoreHoursReadDependencies, RateLimitDependencies {
  readonly openOrders: StoreOpenOrders;
}

export type { ClosingPlan };

/**
 * `store-closing.preview` (ADR-0064 decision 9): whether the store may close on these dates, the
 * open orders it still has in them, and the confirmation a save of the closing must name. Writes
 * nothing; counted with the saves, because it reads orders. Rule `permissions [sellers.store-status.manage]`, approved sellers only; the list holds
 * references and times, no customer, goods or money.
 */
export class StoreClosingPreview extends UseCase<
  StoreClosingDates,
  ClosingPlan,
  StoreClosingPreviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-closing-preview',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_STATUS_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreClosingPreviewDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StoreClosingDates,
  ): Promise<Result<ClosingPlan, StoreClosingPreviewFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    return guarded<ClosingPlan, StoreClosingPreviewFailure>(
      context,
      'sellers.store-closing-preview.failed',
      async () => {
        const { accountId } = owner;
        const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, accountId);
        if (!reserved.ok) return reserved;
        const dates = parseClosingDates(input ?? {});
        if (!dates.ok) return err({ code: 'validation.failed', fields: dates.error });
        const rules = await storeMarketRules(this.deps, context);
        if (rules === null) return err({ code: 'sellers.unavailable' });
        const now = this.deps.clock.now();
        const read = await this.deps.unitOfWork.run<StoreNow, StoreHoursFailure>(
          context.market,
          async () => {
            const store = await readStoreNow(this.deps, context, owner.sellerId, now, rules);
            return store === null ? err({ code: 'sellers.unavailable' }) : ok(store);
          },
          { readOnly: true },
        );
        if (!read.ok) return read;
        const closing = closingOf(read.value, dates.value);
        if (!closing.ok) return err({ code: 'validation.failed', fields: closing.error });
        return closingPlan(this.deps.openOrders, context, read.value, closing.value);
      },
    );
  }
}

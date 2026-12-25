import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_STATUS_MANAGE } from '../../contracts/permissions';
import { StoreStatusEnded } from '../../domain/audit';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import { logDraftOutcome, reserveRateLimits, sellerActorOf } from '../draft/draft-support';
import type { AccessUnavailable, RequestThrottled } from '../draft/draft-support';
import type { DraftConflict, DraftValidationFailed } from '../draft/draft-view';
import { guarded } from '../store-settings/order-alerts';
import type { StoreHoursFailure } from '../store-settings/store-hours';
import {
  readStoreNow,
  storeMarketRules,
  storeStatusView,
  type StoreStatusView,
} from '../store-settings/store-status';
import type { StoreStatusChangeDependencies } from './store-status-set.use-case';

export interface StoreStatusEndInput {
  /** The busy time, pause or closing the member saw. */
  readonly id?: unknown;
}

export type StoreStatusEndFailure =
  StoreHoursFailure | AccessUnavailable | DraftValidationFailed | RequestThrottled | DraftConflict;

/**
 * `store-status.end` (ADR-0064; seller panel upgrade PR 1.1): ends a busy time, a pause or a closing
 * (in force or planned) now. It names the one the member saw: when that has passed or another took
 * its place, it is `conflict.stale` and nothing changes. The hours of the store decide whether it
 * is open then. Rule `permissions [sellers.store-status.manage]`, approved sellers only. The one
 * change allowed while the Market's switch is off: it only takes away what would stop orders later.
 */
export class StoreStatusEnd extends UseCase<
  StoreStatusEndInput,
  StoreStatusView,
  StoreStatusEndFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-status-end',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_STATUS_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Omit<StoreStatusChangeDependencies, 'ids'>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StoreStatusEndInput,
  ): Promise<Result<StoreStatusView, StoreStatusEndFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, storeHours, audit, clock } = this.deps;
    const result = await guarded(context, 'sellers.store-status-end.failed', async () => {
      const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, owner.accountId);
      if (!reserved.ok) return reserved;
      const id = typeof input?.id === 'string' ? parseId<'StoreStatusPeriod'>(input.id) : null;
      if (id === null || !id.ok) {
        const fields = [{ path: 'id', code: 'format' }];
        return err({ code: 'validation.failed' as const, fields });
      }
      const rules = await storeMarketRules(this.deps, context);
      if (rules === null) return err({ code: 'sellers.unavailable' as const });
      const now = clock.now();
      return unitOfWork.run<StoreStatusView, StoreStatusEndFailure>(market, async () => {
        const stamp = { by: owner.accountId, at: now };
        await storeHours.claimStatus(market, owner.sellerId, stamp);
        const store = await readStoreNow(this.deps, context, owner.sellerId, now, rules);
        if (store === null) return err({ code: 'sellers.unavailable' });
        const { shortStatus, closedDays } = storeStatusView(store);
        const row = [shortStatus, closedDays].find((one) => one?.id === id.value);
        if (row == null) return err({ code: 'conflict.stale' });
        const ended = await storeHours.endStatus(market, owner.sellerId, row.id, stamp);
        if (!ended) return err({ code: 'conflict.stale' });
        await audit.record(
          context,
          StoreStatusEnded.entry(owner.sellerId, {
            before: { periodId: row.id, kind: 'kind' in row ? row.kind : 'closed' },
          }),
        );
        const gone = row === closedDays ? { closedDays: null } : { shortStatus: null };
        return ok(
          storeStatusView({
            ...store,
            stored: { ...store.stored, ...gone },
            schedule: { ...store.schedule, ...gone },
          }),
        );
      });
    });
    logDraftOutcome(
      'store-status-end',
      context,
      owner.sellerId,
      result.ok ? 'ended' : result.error.code,
    );
    return result;
  }
}

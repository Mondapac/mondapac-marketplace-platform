import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_STATUS_MANAGE } from '../../contracts/permissions';
import { StoreStatusSet } from '../../domain/audit';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import type { HoursProblem } from '../../domain/store-hours';
import {
  closesOn,
  PAUSE_REASONS,
  shortEndOf,
  type PauseReason,
  type StoredShortStatus,
} from '../../domain/store-status';
import {
  logDraftOutcome,
  reserveRateLimits,
  sellerActorOf,
  type AccessUnavailable,
  type RateLimitDependencies,
  type RequestThrottled,
} from '../draft/draft-support';
import type { DraftValidationFailed } from '../draft/draft-view';
import { guarded } from '../store-settings/order-alerts';
import {
  switchedOff,
  type StoreHoursFailure,
  type StoreHoursReadDependencies,
  type StoreHoursSwitchedOff,
} from '../store-settings/store-hours';
import {
  readStoreNow,
  storeMarketRules,
  storeStatusView,
  supersede,
  type StoreStatusView,
} from '../store-settings/store-status';

export type StoreStatusSetInput = {
  /** How long, from now; null: until the store opens again on a later date. */
  readonly minutes?: unknown;
} & (
  | { readonly kind: 'busy'; readonly extraMinutes?: unknown }
  | { readonly kind: 'paused'; readonly reason?: unknown }
);

export type StoreStatusSetFailure =
  | StoreHoursFailure
  | StoreHoursSwitchedOff
  | AccessUnavailable
  | DraftValidationFailed
  | RequestThrottled
  | { readonly code: 'store-status.closed-now' };

export interface StoreStatusChangeDependencies
  extends StoreHoursReadDependencies, RateLimitDependencies {
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
}

/**
 * `store-status.set` (ADR-0064 decision 2; seller panel upgrade PR 1.1): the store is busy, or
 * pauses, from now until an instant. It takes the place of the busy time or pause that runs, so the
 * two never run together. At the latest it ends at the store's first opening on a later local date
 * and within the Market's limit. Rule `permissions [sellers.store-status.manage]`, approved sellers
 * only. No version is named: a member who pauses means it, whatever another member set before.
 * Refused while the Market's switch is off.
 */
export class StoreStatusSetShort extends UseCase<
  StoreStatusSetInput,
  StoreStatusView,
  StoreStatusSetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-status-set',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_STATUS_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreStatusChangeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StoreStatusSetInput,
  ): Promise<Result<StoreStatusView, StoreStatusSetFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, storeHours, audit, ids, clock } = this.deps;
    const result = await guarded(context, 'sellers.store-status-set.failed', async () => {
      const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, owner.accountId);
      if (!reserved.ok) return reserved;
      const rules = await storeMarketRules(this.deps, context);
      if (rules === null) return err({ code: 'sellers.unavailable' as const });
      if (!rules.market.enabled) return switchedOff;
      const refused = (fields: readonly HoursProblem[]) =>
        err({ code: 'validation.failed' as const, fields });
      const { busyStepsMinutes } = rules.limits;
      if (input.kind === 'busy' && !busyStepsMinutes.includes(input.extraMinutes as number)) {
        return refused([{ path: 'extraMinutes', code: 'not-allowed' }]);
      }
      if (input.kind === 'paused' && !PAUSE_REASONS.includes(input.reason as PauseReason)) {
        return refused([{ path: 'reason', code: 'not-allowed' }]);
      }
      const now = clock.now();
      return unitOfWork.run<StoreStatusView, StoreStatusSetFailure>(market, async () => {
        const stamp = { by: owner.accountId, at: now };
        await storeHours.claimStatus(market, owner.sellerId, stamp);
        const store = await readStoreNow(this.deps, context, owner.sellerId, now, rules);
        if (store === null) return err({ code: 'sellers.unavailable' });
        const { stored, schedule } = store;
        if (closesOn(schedule.closedDays, store.today)) {
          return err({ code: 'store-status.closed-now' });
        }
        const until = shortEndOf(input.minutes, schedule, now, rules.limits);
        if (!until.ok) return refused(until.error);
        const span = {
          id: ids.next<'StoreStatusPeriod'>(),
          startsAt: now,
          until: until.value,
        };
        const status: StoredShortStatus =
          input.kind === 'busy'
            ? { kind: 'busy', ...span, extraMinutes: input.extraMinutes as number, reason: null }
            : { kind: 'paused', ...span, reason: input.reason as PauseReason };
        await supersede(storeHours, context, owner, store, stored.shortStatus);
        await storeHours.addStatus(
          market,
          owner.sellerId,
          status.kind === 'busy' ? status : { ...status, reason: status.reason! },
          stamp,
        );
        await audit.record(
          context,
          StoreStatusSet.entry(owner.sellerId, {
            before: { replacedId: schedule.shortStatus === null ? null : stored.shortStatus!.id },
            after: {
              periodId: status.id,
              kind: status.kind,
              startsAt: now,
              until: status.until,
              extraMinutes: status.kind === 'busy' ? status.extraMinutes : null,
              reason: status.reason,
              firstDate: null,
              lastDate: null,
              hasMessage: null,
              confirmedOrders: null,
            },
          }),
        );
        return ok(
          storeStatusView({
            ...store,
            stored: { ...stored, shortStatus: status },
            schedule: { ...schedule, shortStatus: status },
          }),
        );
      });
    });
    logDraftOutcome(
      `store-status-${input.kind}`,
      context,
      owner.sellerId,
      result.ok ? 'saved' : result.error.code,
    );
    return result;
  }
}

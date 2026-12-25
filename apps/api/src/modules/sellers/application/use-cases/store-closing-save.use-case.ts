import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_STATUS_MANAGE } from '../../contracts/permissions';
import { StoreStatusSet } from '../../domain/audit';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import { parseStoreLine } from '../../domain/store-about';
import { CLOSING_MESSAGE_MAX, type HoursProblem } from '../../domain/store-hours';
import { parseClosingDates, type StoredClosedDays } from '../../domain/store-status';
import {
  logDraftOutcome,
  reserveRateLimits,
  sellerActorOf,
  type AccessUnavailable,
  type RequestThrottled,
  type SellerActor,
} from '../draft/draft-support';
import type { DraftValidationFailed } from '../draft/draft-view';
import type { StoreOpenOrders } from '../ports/store-open-orders';
import { guarded } from '../store-settings/order-alerts';
import { publicLineProblems, type PublicLineDependencies } from '../store-settings/public-lines';
import {
  switchedOff,
  type StoreHoursFailure,
  type StoreHoursSwitchedOff,
} from '../store-settings/store-hours';
import {
  closingOf,
  closingPlan,
  readStoreNow,
  storeMarketRules,
  storeStatusView,
  supersede,
  type StoreNow,
  type StoreStatusView,
} from '../store-settings/store-status';
import type { StoreClosingDates } from './store-closing-preview.use-case';
import type { StoreStatusChangeDependencies } from './store-status-set.use-case';

export interface StoreClosingSaveInput extends StoreClosingDates {
  /** Public, one line; null: none. */
  readonly message?: unknown;
  /** What the preview answered for these dates. */
  readonly confirmation?: unknown;
}

export type StoreClosingSaveFailure =
  | StoreHoursFailure
  | StoreHoursSwitchedOff
  | AccessUnavailable
  | DraftValidationFailed
  | RequestThrottled
  /** The open orders, or the closing it replaces, changed since the preview: show the list again. */
  | { readonly code: 'store-status.orders-changed' };

export interface StoreClosingSaveDependencies
  extends StoreStatusChangeDependencies, PublicLineDependencies {
  readonly openOrders: StoreOpenOrders;
}

const dateCode = (date: Temporal.PlainDate): number =>
  date.year * 10_000 + date.month * 100 + date.day;

/**
 * `store-closing.save` (ADR-0064 decisions 2, 7 and 9; seller panel upgrade PR 1.1): the store is
 * closed for days. One that begins today begins at once and ends a busy time or pause. It takes the
 * place of the planned closing; a store closed today can only change the end. It cancels no order and
 * moves no deadline, so the member confirms the list of open orders first. Rule `permissions
 * [sellers.store-status.manage]`, approved sellers only. Refused while the Market's switch is off.
 */
export class StoreClosingSave extends UseCase<
  StoreClosingSaveInput,
  StoreStatusView,
  StoreClosingSaveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-closing-save',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_STATUS_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreClosingSaveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StoreClosingSaveInput,
  ): Promise<Result<StoreStatusView, StoreClosingSaveFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const result = await guarded(context, 'sellers.store-closing-save.failed', () =>
      this.save(context, owner, input ?? {}),
    );
    logDraftOutcome(
      'store-closing-save',
      context,
      owner.sellerId,
      result.ok ? 'saved' : result.error.code,
    );
    return result;
  }

  private async save(
    context: CallContext,
    owner: SellerActor,
    input: StoreClosingSaveInput,
  ): Promise<Result<StoreStatusView, StoreClosingSaveFailure>> {
    const { market } = context;
    const { unitOfWork, storeHours, audit, ids, clock, openOrders } = this.deps;
    const refused = (fields: readonly HoursProblem[]) =>
      err({ code: 'validation.failed' as const, fields });
    const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, owner.accountId);
    if (!reserved.ok) return reserved;
    const dates = parseClosingDates(input);
    const message = parseStoreLine(input.message, CLOSING_MESSAGE_MAX);
    if (!dates.ok) return refused(dates.error);
    if (!message.ok) return refused([{ path: 'message', code: message.error.rule }]);
    const text = message.value;
    const checked = await publicLineProblems(
      this.deps,
      context,
      text === null ? [] : [{ path: 'message', text }],
    );
    if (!checked.ok) return checked;
    if (checked.value.length > 0) return refused(checked.value);
    const rules = await storeMarketRules(this.deps, context);
    if (rules === null) return err({ code: 'sellers.unavailable' });
    if (!rules.market.enabled) return switchedOff;
    const now = clock.now();
    const readStore = async (): Promise<Result<StoreNow, StoreHoursFailure>> => {
      const store = await readStoreNow(this.deps, context, owner.sellerId, now, rules);
      return store === null ? err({ code: 'sellers.unavailable' }) : ok(store);
    };
    // The list comes from ordering, which opens a unit of its own, so it is read before ours. An
    // order placed in between is one of those the store still takes until it is closed.
    const seen = await unitOfWork.run<StoreNow, StoreHoursFailure>(market, readStore, {
      readOnly: true,
    });
    if (!seen.ok) return seen;
    const wanted = closingOf(seen.value, dates.value);
    if (!wanted.ok) return refused(wanted.error);
    const plan = await closingPlan(openOrders, context, seen.value, wanted.value);
    if (!plan.ok) return plan;
    if (plan.value.confirmation !== input.confirmation) {
      return err({ code: 'store-status.orders-changed' });
    }

    return unitOfWork.run<StoreStatusView, StoreClosingSaveFailure>(market, async () => {
      const stamp = { by: owner.accountId, at: now };
      await storeHours.claimStatus(market, owner.sellerId, stamp);
      const locked = await readStore();
      if (!locked.ok) return locked;
      const store = locked.value;
      const { stored, schedule } = store;
      if (stored.closedDays?.id !== seen.value.stored.closedDays?.id) {
        return err({ code: 'store-status.orders-changed' });
      }
      // Again under the lock: the hours may have changed since.
      const closing = closingOf(store, dates.value);
      if (!closing.ok) return refused(closing.error);
      const row: StoredClosedDays = {
        id: ids.next<'StoreStatusPeriod'>(),
        ...closing.value,
        message: text,
      };
      const atOnce = !(Temporal.PlainDate.compare(row.firstDate, store.today) > 0);
      await supersede(storeHours, context, owner, store, stored.closedDays);
      if (atOnce) await supersede(storeHours, context, owner, store, stored.shortStatus);
      await storeHours.addStatus(market, owner.sellerId, { kind: 'closed', ...row }, stamp);
      const replaced = storeStatusView(store).closedDays;
      await audit.record(
        context,
        StoreStatusSet.entry(owner.sellerId, {
          before: { replacedId: replaced?.id ?? null },
          after: {
            periodId: row.id,
            kind: 'closed',
            startsAt: row.startsAt,
            until: null,
            extraMinutes: null,
            reason: null,
            firstDate: dateCode(row.firstDate),
            lastDate: dateCode(row.lastDate),
            hasMessage: text !== null,
            confirmedOrders: plan.value.orders.length,
          },
        }),
      );
      const short = atOnce ? { shortStatus: null } : {};
      return ok(
        storeStatusView({
          ...store,
          stored: { ...stored, ...short, closedDays: row },
          schedule: { ...schedule, ...short, closedDays: row },
        }),
      );
    });
  }
}

import { err, ok, type Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ContentFilter } from '../../../../platform/content-filter/content-filter';
import { SELLERS_STORE_HOURS_MANAGE } from '../../contracts/permissions';
import { StoreHoursChanged } from '../../domain/audit';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import {
  longestChosenClosing,
  openMinutesAlwaysReachable,
  parseStoreHours,
  sameStoreHours,
  specialDayOverlaps,
  type HoursProblem,
  type StoreHours,
} from '../../domain/store-hours';
import {
  logDraftOutcome,
  reserveRateLimits,
  sellerActorOf,
  type AccessUnavailable,
  type RateLimitDependencies,
  type RequestThrottled,
  type SellerActor,
} from '../draft/draft-support';
import type { DraftConflict, DraftValidationFailed } from '../draft/draft-view';
import { NO_STORE_HOURS, type StoredStoreHours } from '../ports/store-hours.repository';
import type { StoreProfileLocalesPolicy } from '../ports/store-profile-locales';
import type { StoreTextClaimCheck } from '../ports/store-text-claim-check';
import { guarded } from '../store-settings/order-alerts';
import {
  approvedZoneOf,
  calendarOf,
  localDateAt,
  scheduleOf,
  storeHoursView,
  type StoreHoursFailure,
  type StoreHoursReadDependencies,
  type StoreHoursView,
} from '../store-settings/store-hours';
import { storeHoursAuditOf } from '../store-settings/store-hours-audit';

export interface StoreHoursSaveInput {
  readonly expectedVersion?: unknown;
  /** The weekly periods, or null to follow the Market's hours. */
  readonly week?: unknown;
  readonly specialDays?: unknown;
}

export type StoreHoursSaveFailure =
  StoreHoursFailure | AccessUnavailable | DraftValidationFailed | RequestThrottled | DraftConflict;

export interface StoreHoursSaveDependencies
  extends StoreHoursReadDependencies, RateLimitDependencies {
  readonly audit: AuditWriter;
  readonly claimCheck: StoreTextClaimCheck;
  readonly contentFilter: ContentFilter;
  readonly localesPolicy: StoreProfileLocalesPolicy;
}

const refused = (fields: readonly HoursProblem[]) =>
  err({ code: 'validation.failed' as const, fields });

/**
 * `store-hours.save` (ADR-0064 decisions 2, 7 and 9; seller panel upgrade PR 1.1): the store's
 * weekly hours and special days, whole. Rule `permissions [sellers.store-hours.manage]`, approved
 * sellers only; the seller is `ActorContext.sellerId`. The checks run under the store's row lock:
 * no two periods overlap, chosen closed days stay within the Market's closing limit, and an order
 * paid at any time finds the Market's acceptance minutes. A stale `expectedVersion` is
 * `conflict.stale`; a save that changes nothing writes and audits nothing. No admin approves it.
 */
export class StoreHoursSave extends UseCase<
  StoreHoursSaveInput,
  StoreHoursView,
  StoreHoursSaveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-hours-save',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_HOURS_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreHoursSaveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StoreHoursSaveInput,
  ): Promise<Result<StoreHoursView, StoreHoursSaveFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const result = await guarded(context, 'sellers.store-hours-save.failed', () =>
      this.save(context, owner, input ?? {}),
    );
    logDraftOutcome(
      'store-hours-save',
      context,
      owner.sellerId,
      result.ok ? 'saved' : result.error.code,
    );
    return result;
  }

  private async save(
    context: CallContext,
    owner: SellerActor,
    input: StoreHoursSaveInput,
  ): Promise<Result<StoreHoursView, StoreHoursSaveFailure>> {
    const { market } = context;
    const { unitOfWork, storeHours, revisions, audit, clock } = this.deps;
    const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, owner.accountId);
    if (!reserved.ok) return reserved;

    const { expectedVersion } = input;
    if (
      typeof expectedVersion !== 'number' ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0
    ) {
      return refused([{ path: 'expectedVersion', code: 'format' }]);
    }
    const limits = this.deps.storeHoursLimits.limits(market);
    const marketHours = await this.deps.marketHours.read(context);
    if (limits === null || marketHours === null) return err({ code: 'sellers.unavailable' });
    const now = clock.now();
    const read = await unitOfWork.run<
      { readonly zone: string; readonly stored: StoredStoreHours },
      StoreHoursFailure
    >(
      market,
      async () => {
        const zone = await approvedZoneOf(revisions, market, owner.sellerId);
        if (zone === null) return err({ code: 'sellers.unavailable' });
        const from = localDateAt(now, zone);
        const found = await storeHours.findMany(market, [owner.sellerId], from);
        return ok({ zone, stored: found.get(owner.sellerId) ?? NO_STORE_HOURS });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { zone } = read.value;
    if (read.value.stored.hoursVersion !== expectedVersion) return err({ code: 'conflict.stale' });
    const today = localDateAt(now, zone);
    const parsed = parseStoreHours(input, limits, today);
    if (!parsed.ok) return refused(parsed.error);
    const wanted = parsed.value;
    const calendar = calendarOf(this.deps.storeHoursLimits, market, zone, today, limits);
    const view = (version: number) =>
      ok(storeHoursView(wanted, version, { zone, market: marketHours, limits, calendar }));
    if (sameStoreHours(read.value.stored, wanted)) return view(expectedVersion);
    // Both text checks run before the unit: the claim check opens one of its own.
    const texts = await this.labelProblems(context, input, wanted);
    if (!texts.ok) return texts;
    if (texts.value.length > 0) return refused(texts.value);

    return unitOfWork.run<StoreHoursView, StoreHoursSaveFailure>(market, async () => {
      const claimed = await storeHours.claim(market, owner.sellerId, {
        expectedVersion,
        by: owner.accountId,
        at: now,
      });
      if (!claimed) return err({ code: 'conflict.stale' });
      // A new zone approved since the dates were read makes them other dates.
      if ((await approvedZoneOf(revisions, market, owner.sellerId)) !== zone) {
        return err({ code: 'conflict.stale' });
      }
      const yesterday = today.subtract({ days: 1 });
      const found = await storeHours.findMany(market, [owner.sellerId], yesterday);
      const stored = found.get(owner.sellerId) ?? NO_STORE_HOURS;
      const isPast = (day: { readonly date: Temporal.PlainDate }) => day.date.equals(yesterday);
      // Yesterday's special day may still be running past midnight, so it stays one more day.
      const kept = stored.specialDays.filter(isPast);
      const next: StoreHours = { week: wanted.week, specialDays: [...kept, ...wanted.specialDays] };
      const schedule = scheduleOf({ ...next, version: stored.version }, zone, marketHours.week);
      const problems: HoursProblem[] = [
        ...specialDayOverlaps(schedule, wanted.specialDays),
        ...(longestChosenClosing(schedule) > limits.closedDaysMax
          ? [{ path: 'specialDays', code: 'closed-too-long' }]
          : []),
      ];
      if (problems.length > 0) return refused(problems);
      if (!openMinutesAlwaysReachable(schedule, today, marketHours.acceptanceMinutes)) {
        return refused([{ path: 'week', code: 'too-little-open-time' }]);
      }
      await storeHours.replace(market, owner.sellerId, next);
      await audit.record(
        context,
        StoreHoursChanged.entry(owner.sellerId, storeHoursAuditOf(read.value.stored, wanted)),
      );
      return view(expectedVersion + 1);
    });
  }

  /** The labels that hold a certification claim or a blocked term, by the path the panel sent. */
  private async labelProblems(
    context: CallContext,
    input: StoreHoursSaveInput,
    wanted: StoreHours,
  ): Promise<Result<readonly HoursProblem[], StoreHoursFailure>> {
    const sent = (input.specialDays as readonly { readonly date: string }[]).map(
      ({ date }) => date,
    );
    const labels = wanted.specialDays.flatMap(({ date, label }) =>
      label === null
        ? []
        : [{ path: `specialDays.${sent.indexOf(date.toString())}.label`, text: label }],
    );
    if (labels.length === 0) return ok([]);
    const locale = this.deps.localesPolicy.locales(context.market).defaultLocale;
    const flags = await this.deps.claimCheck.flagged(
      context,
      labels.map(({ text }) => ({ locale, text })),
    );
    if (!flags.ok) return err({ code: 'sellers.unavailable' });
    return ok([
      ...labels.flatMap(({ path }, i) =>
        flags.value[i] === true ? [{ path, code: 'claim-term' }] : [],
      ),
      ...this.deps.contentFilter
        .problems(context.market, Object.fromEntries(labels.map(({ path, text }) => [path, text])))
        .map(({ path, code }) => ({ path, code })),
    ]);
  }
}

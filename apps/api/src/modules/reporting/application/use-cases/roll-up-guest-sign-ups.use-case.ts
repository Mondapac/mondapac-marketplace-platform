import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { GUEST_SIGN_UP_RETENTION } from '../../domain/guest-sign-ups';
import type { GuestSignUpSources } from '../ports/guest-sign-up-sources';
import type { GuestSignUpStore } from '../ports/guest-sign-up-store';

export interface RollUpGuestSignUpsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly store: GuestSignUpStore;
  readonly sources: GuestSignUpSources;
  readonly clock: Clock;
}

export interface GuestSignUpRollUp {
  /** Days counted and deleted at identity by this run. */
  readonly days: number;
  /** Days an owner could not answer now; tried again next run. */
  readonly failedDays: number;
  /** Rows of totals past their 13 months. */
  readonly purged: number;
}

const logger = new Logger('RollUpGuestSignUps');

/**
 * `reporting.roll-up-guest-sign-ups` (guest sign-up PR 1.2): turns the accounts created on a UTC day
 * into totals once every one of them has had 30 days to order. Rule `system`. Per day: count, keep
 * the totals (once), then tell identity to delete the rows. Safe to stop anywhere and to repeat: a
 * day that already has totals keeps them and only its deletion is tried again. A day an owner cannot
 * answer now is logged by its day and reason (no id) and tried again next run; identity's own purge
 * deletes the rows on day 34 whatever happens here. Then the totals older than 13 months go.
 */
export class RollUpGuestSignUps extends UseCase<Record<string, never>, GuestSignUpRollUp, never> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.roll-up-guest-sign-ups',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RollUpGuestSignUpsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<GuestSignUpRollUp, never>> {
    const { market } = context;
    const { sources, store, unitOfWork, clock } = this.deps;
    let days = 0;
    let failedDays = 0;
    const due = await sources.daysToCount(context);
    if (!due.ok) throw new Error(`${RollUpGuestSignUps.access.name}: ${due.error.code}`);
    for (const day of due.value) {
      const failure = await this.#rollUp(context, day);
      if (failure === null) {
        days += 1;
        continue;
      }
      failedDays += 1;
      logger.warn({
        msg: 'reporting.guest-sign-ups.day-failed',
        day: day.toString(),
        reason: failure,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    const today = clock.now().toZonedDateTimeISO('UTC').toPlainDate();
    const purged = await unitOfWork.run(market, async () =>
      ok(await store.purgeBefore(market, today.subtract(GUEST_SIGN_UP_RETENTION))),
    );
    return ok({ days, failedDays, purged: purged.ok ? purged.value : 0 });
  }

  /** Null when the day is done; else why not. */
  async #rollUp(context: CallContext, day: Temporal.PlainDate): Promise<string | null> {
    try {
      return await this.#countAndForget(context, day);
    } catch (error) {
      // One day that throws (a lock timeout) never stops the later days or the purge. Its class only.
      return error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
        ? `threw:${error.constructor.name}`
        : 'threw';
    }
  }

  async #countAndForget(context: CallContext, day: Temporal.PlainDate): Promise<string | null> {
    const { market } = context;
    // The owners are read before the unit (their own units).
    const totals = await this.deps.sources.totalsOf(context, day);
    if (!totals.ok) return totals.error.code;
    if (totals.value.length > 0) {
      const recordedAt = this.deps.clock.now();
      await this.deps.unitOfWork.run(market, async () =>
        ok(await this.deps.store.insertDay(market, day, totals.value, recordedAt)),
      );
    }
    const forgotten = await this.deps.sources.forget(context, day);
    return forgotten.ok ? null : forgotten.error.code;
  }
}

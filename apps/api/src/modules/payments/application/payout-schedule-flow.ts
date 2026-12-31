import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import { PayoutPauseFailed, PayoutSchedulePaused, PayoutScheduleResumed } from '../domain/audit';
import { desiredSchedule, scheduleKey } from '../domain/payout-change';
import { PAUSE_ENDING_NOTICE_HOURS } from '../domain/payout-account-report';
import { noteReport } from './account-report-flow';
import type { PaymentsDependencies } from './payments-dependencies';
import type { ConnectedAccountRecord } from './ports/connected-account-store';

const logger = new Logger('PayoutSchedules');

/** Accounts looked at per run; the next run takes the rest. */
export const SCHEDULE_BATCH = 25;

export interface ScheduleSyncSummary {
  readonly paused: number;
  readonly resumed: number;
  /** Stripe did not take the write (unavailable or refused): tried again on the next run. */
  readonly problems: readonly {
    readonly sellerId: string;
    readonly action: 'pause' | 'resume';
    readonly code: 'payment.provider-unavailable' | 'payment.provider-rejected';
  }[];
}

export type ScheduleSyncFailure = AccessDenied;

/**
 * Tells the admins two days ahead that the pause of a report they have not settled ends: until then they
 * can close the account. Once per report.
 */
async function notePausesEnding(deps: PaymentsDependencies, context: CallContext): Promise<void> {
  const { market } = context;
  await deps.unitOfWork.run<undefined, never>(market, async () => {
    const at = deps.clock.now();
    const until = at.add(Temporal.Duration.from({ hours: PAUSE_ENDING_NOTICE_HOURS }));
    for (const report of await deps.reports.endingSoon(market, at, until, SCHEDULE_BATCH)) {
      if (await deps.reports.notePauseEnding(market, report.id, at)) {
        await noteReport(deps, context, report, 'pause-ending', at);
      }
    }
    return ok(undefined);
  });
}

/**
 * `sync-payout-schedules`: the one place that writes a payout schedule to Stripe. Per account it
 * compares what is wanted now (manual while `payouts_paused_until` is in the future, else the
 * Market's own schedule) with what was last applied, writes the difference with an idempotency
 * key of the change (`payout-pause:<id>` / `payout-resume:<id>`), and records the applied state
 * and an audit row only after Stripe accepted it. A Stripe error changes no applied state and is
 * tried again on the next run (an answered error moves the key's revision, a timeout does not,
 * because Stripe keeps error answers per key for 24 h); a failed pause is also audited. The event handler never calls Stripe for this: it only moves
 * `payouts_paused_until` and marks a pause that a read found undone. The account is read again
 * just before its write, so a change that arrived since the batch was read is not undone.
 */
export async function syncPayoutSchedules(
  deps: PaymentsDependencies,
  context: CallContext,
): Promise<Result<ScheduleSyncSummary, ScheduleSyncFailure>> {
  const market = context.market;
  const normal = deps.policy.normalPayoutSchedule(market);
  if (normal === null) return ok({ paused: 0, resumed: 0, problems: [] });
  const due = await deps.unitOfWork.run<readonly ConnectedAccountRecord[], never>(
    market,
    async () =>
      ok(await deps.accounts.dueForScheduleSync(market, deps.clock.now(), SCHEDULE_BATCH)),
    { readOnly: true },
  );
  if (!due.ok) return due;
  let paused = 0;
  let resumed = 0;
  const problems: {
    sellerId: string;
    action: 'pause' | 'resume';
    code: ScheduleSyncSummary['problems'][number]['code'];
  }[] = [];
  for (const listed of due.value) {
    const fresh = await deps.unitOfWork.run<ConnectedAccountRecord | null, never>(
      market,
      async () => ok(await deps.accounts.find(market, listed.sellerId)),
      { readOnly: true },
    );
    if (!fresh.ok || fresh.value === null) continue;
    const record = fresh.value;
    const wanted = desiredSchedule(record.payoutsPausedUntil, deps.clock.now());
    if (
      record.accountRef === null ||
      record.lastChangeId === null ||
      wanted === (record.payoutScheduleApplied ?? 'normal')
    ) {
      continue;
    }
    const pause = wanted === 'manual';
    const written = await deps.connect.setPayoutSchedule(
      record.accountRef,
      pause ? 'manual' : normal,
      scheduleKey(pause ? 'pause' : 'resume', record.lastChangeId, record.payoutScheduleRevision),
    );
    const changeId = record.lastChangeId as Id<'PayoutChange'>;
    const sellerId = record.sellerId as Id<'Seller'>;
    if (!written.ok) {
      problems.push({
        sellerId: record.sellerId,
        action: pause ? 'pause' : 'resume',
        code: written.error.code,
      });
      // Stripe keeps an error answer for the key for 24 h: an answered error needs a new key on
      // the next run; a timeout or lost connection keeps the key (the write may have happened).
      const answered =
        written.error.code === 'payment.provider-rejected' || written.error.answered === true;
      await deps.unitOfWork.run<true, never>(market, async () => {
        if (answered) {
          await deps.accounts.bumpScheduleRevision(
            market,
            record.sellerId,
            record.payoutScheduleRevision,
            deps.clock.now(),
          );
        }
        if (pause) {
          await deps.audit.record(
            context,
            PayoutPauseFailed.entry(sellerId, {
              after: {
                changeId,
                reason:
                  written.error.code === 'payment.provider-rejected' ? 'rejected' : 'unavailable',
              },
            }),
          );
        }
        return ok(true);
      });
      continue;
    }
    const stored = await deps.unitOfWork.run<boolean, never>(market, async () => {
      const kept = await deps.accounts.markScheduleApplied(
        market,
        record.sellerId,
        wanted,
        deps.clock.now(),
        { lastChangeId: changeId, revision: record.payoutScheduleRevision },
      );
      // The account moved since the read: nothing is stored, the next run decides again.
      if (!kept) return ok(false);
      await deps.audit.record(
        context,
        pause
          ? PayoutSchedulePaused.entry(sellerId, { after: { changeId } })
          : PayoutScheduleResumed.entry(sellerId, { after: { changeId } }),
      );
      if (!pause) {
        // After 14 days Stripe pays out again, settled or not: the admins must know, because money on a
        // hijacked account then leaves it.
        const at = deps.clock.now();
        for (const report of await deps.reports.openOf(market, record.sellerId)) {
          if (await deps.reports.notePauseEnded(market, report.id, at)) {
            await noteReport(deps, context, report, 'pause-ended', at);
          }
        }
      }
      return ok(true);
    });
    if (!stored.ok || !stored.value) continue;
    if (pause) paused += 1;
    else resumed += 1;
  }
  // After the schedules: a notice that fails must never keep a pause from Stripe.
  try {
    await notePausesEnding(deps, context);
  } catch (error) {
    logger.error({
      msg: 'payments.pause-ending-notice-failed',
      marketId: market.marketId,
      correlationId: context.correlationId,
      err: error,
    });
  }
  return ok({ paused, resumed, problems });
}

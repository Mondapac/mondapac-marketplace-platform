import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { MAX_UNIT_TIMEOUT_MS } from '../../../platform/unit-of-work/unit-of-work';
import {
  dayWindow,
  dueDays,
  hasLostDay,
  isPayoutKind,
  nightOf,
  SILENT_DAYS,
  stopsTheNight,
  MONEY_CHECKS,
  type Coverage,
  type DueDay,
  type FoundDifference,
  type MoneyCheckName,
  type Night,
  type StoredDifference,
} from '../domain/money-check';
import { alertMoneyCheck, writeFound } from './money-check-writer';
import type { MoneyCheckDependencies } from './payout-dependencies';
import { comparePayouts, postMissing, type MissingPosting } from './payout-money-check';
import { LOOK_AGAIN_AT_ONCE, type MoneyCheckAnswer } from './ports/money-check-source';

// The nightly money check (accounting 1.3; docs/design/domain/commission-payouts.md 4.9a). The job
// comes every hour and does what the night still misses: the days without an answer, the newest
// first, then the live differences no day has shown again. Reads of Stripe and of payments are made
// outside every unit; what one check found on one day is written in one unit.

/** No new day is started after this. */
const START_DAYS_FOR = Temporal.Duration.from({ minutes: 6 });
/** Nothing is asked of Stripe after this: the job's lock ends at ten minutes. */
const ASK_FOR = Temporal.Duration.from({ minutes: 8, seconds: 30 });
/** How long a payout that ended as not sent is still compared: a lost send can turn up late. */
const NOT_SENT_FOR = Temporal.Duration.from({ hours: 90 * 24 });
/** Live differences looked at again in one pass. */
const LOOKED_AT_AGAIN = 500;

export interface MoneyCheckSummary {
  daysCompared: number;
  checksNotRun: number;
  found: number;
  fresh: number;
  gone: number;
  heldSellers: number;
  posted: number;
  /** Transfers payments learned of. */
  recorded: number;
  /** Results that could not be written; the pass went on with the others. */
  failed: number;
}

interface Pass {
  readonly deps: MoneyCheckDependencies;
  readonly context: CallContext;
  readonly night: Night;
  readonly zone: string;
  readonly deadline: Temporal.Instant;
  readonly summary: MoneyCheckSummary;
}

const logger = new Logger('CommissionPayoutsMoneyCheck');

const passed = (pass: Pass, instant: Temporal.Instant) =>
  Temporal.Instant.compare(pass.deps.clock.now(), instant) >= 0;

/**
 * Keeps what one check found. When that fails nothing of it is there: the next pass finds it again,
 * and an admin is told, because until then no payout is held for it.
 */
async function keep(
  pass: Pass,
  what: string,
  check: MoneyCheckName,
  work: () => Promise<unknown>,
): Promise<boolean> {
  const { deps, context } = pass;
  if (await attempt(pass, what, work)) return true;
  await attempt(pass, `${what} alert`, () =>
    deps.unitOfWork.run<null, never>(context.market, async () => {
      await alertMoneyCheck(deps, context, check, 'not-stored');
      return ok(null);
    }),
  );
  return false;
}

/** payments learns of transfers whose event never came, once their differences are stored. */
async function recordTransfers(pass: Pass, transfers: readonly string[]): Promise<void> {
  const { deps, context, deadline } = pass;
  for (let start = 0; start < transfers.length; start += LOOK_AGAIN_AT_ONCE) {
    await attempt(pass, 'missed-transfers', async () => {
      const chunk = transfers.slice(start, start + LOOK_AGAIN_AT_ONCE);
      const recorded = await deps.moneySource.recordTransfers(context, chunk, deadline);
      if (recorded !== 'unavailable') pass.summary.recorded += recorded;
    });
  }
}

/** Runs one write or posting; an error is logged and counted, and the pass goes on. */
async function attempt(pass: Pass, what: string, work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (failure) {
    pass.summary.failed += 1;
    logger.error({
      msg: 'commission-payouts.money-check-write-failed',
      marketId: pass.context.market.marketId,
      correlationId: pass.context.correlationId,
      what,
      err: failure,
    });
    return false;
  }
}

/** Adds the payouts of the day to payments' answer about the transfers. */
async function withPayouts(
  pass: Pass,
  due: DueDay,
  answer: MoneyCheckAnswer,
  movedKeys: readonly string[],
  learnable: readonly string[],
): Promise<{
  answer: MoneyCheckAnswer;
  missing: readonly MissingPosting[];
  /** Only with an answer that is "done": else the differences of these transfers are not stored. */
  learnable: readonly string[];
}> {
  if (answer.state === 'not-run') return { answer, missing: [], learnable: [] };
  const { deps, context, night, zone } = pass;
  const { market } = context;
  const { from, to } = dayWindow(due.day, zone);
  const isNewest = due.day.equals(night.newestDay);
  const ids = await deps.unitOfWork.run<readonly string[], never>(
    market,
    async () =>
      ok([
        ...(await deps.payouts.idsPostedIn(market, from, to)),
        ...(isNewest
          ? await deps.payouts.idsNotSentSince(market, deps.clock.now().subtract(NOT_SENT_FOR))
          : []),
      ]),
    { readOnly: true },
  );
  const compared = ids.ok
    ? await comparePayouts(deps, context, [...movedKeys, ...ids.value])
    : 'unavailable';
  if (compared === 'unavailable') {
    return {
      answer: { state: 'not-run', reason: 'books-unavailable' },
      missing: [],
      learnable: [],
    };
  }
  return {
    answer: {
      state: 'done',
      compared: answer.compared + compared.length,
      differences: [
        ...answer.differences,
        ...compared.flatMap(({ differences }) => (differences === 'unknown' ? [] : differences)),
      ],
    },
    learnable,
    missing: compared.flatMap(({ missing }) => (missing === null ? [] : [missing])),
  };
}

/** One check of one day: its run, what it found, the holds and the alerts, in one unit. */
async function writeDay(
  pass: Pass,
  due: DueDay,
  check: MoneyCheckName,
  answer: MoneyCheckAnswer,
  startedAt: Temporal.Instant,
  lostDay: boolean,
): Promise<void> {
  const { deps, context, night, zone, summary } = pass;
  const { market } = context;
  const at = deps.clock.now();
  const written = await deps.unitOfWork.run<Awaited<ReturnType<typeof writeFound>> | null, never>(
    market,
    async () => {
      const run = {
        id: deps.ids.next<'MoneyCheckRun'>(),
        check,
        day: due.day,
        ...dayWindow(due.day, zone),
        startedAt,
        finishedAt: at,
      };
      if (answer.state === 'not-run') {
        // Asked again every hour, told once a night.
        const told = await deps.moneyChecks.hasFailedSince(market, check, night.begins);
        await deps.moneyChecks.insertRun(market, { ...run, outcome: answer });
        if (!told) await alertMoneyCheck(deps, context, check, 'not-run');
        return ok(null);
      }
      const result = await writeFound(deps, context, {
        check,
        day: due.day,
        found: answer.differences,
        gone: [],
        at,
      });
      await deps.moneyChecks.insertRun(market, {
        ...run,
        outcome: {
          state: 'done',
          compared: answer.compared,
          found: result.found,
          truncated: result.truncated,
        },
      });
      if (lostDay) await alertMoneyCheck(deps, context, check, 'day-missed');
      return ok(result);
    },
    { timeoutMs: MAX_UNIT_TIMEOUT_MS },
  );
  if (!written.ok) return;
  if (written.value === null) {
    summary.checksNotRun += 1;
    return;
  }
  summary.found += written.value.found;
  summary.fresh += written.value.fresh;
  summary.heldSellers += written.value.heldSellers;
}

/** `stop`: no other day would have an answer either. `silent`: Stripe did not answer on this one. */
type DayOutcome = 'compared' | 'silent' | 'stop';

/** Compares one day. `isFirst`: no other day has used up this pass's time. */
async function checkDay(
  pass: Pass,
  due: DueDay,
  lostDays: ReadonlySet<MoneyCheckName>,
  isFirst: boolean,
): Promise<DayOutcome> {
  const { deps, context, zone, summary } = pass;
  const startedAt = deps.clock.now();
  const day = await deps.moneySource.checkDay(context, {
    ...dayWindow(due.day, zone),
    checks: due.checks,
    deadline: pass.deadline,
  });
  const none: MoneyCheckAnswer = { state: 'not-run', reason: 'books-unavailable' };
  let missing: readonly MissingPosting[] = [];
  let learnable: readonly string[] = [];
  const answers = new Map<MoneyCheckName, MoneyCheckAnswer>();
  for (const check of due.checks) {
    let answer = (day === 'unavailable' ? undefined : day.checks[check]) ?? none;
    if (day !== 'unavailable' && check === 'seller-transfers') {
      ({ answer, missing, learnable } = await withPayouts(
        pass,
        due,
        answer,
        day.movedTransferKeys,
        day.learnableTransfers,
      ));
    }
    // The time went to the days before this one: that says nothing about this day, which is still due.
    const outOfTime = answer.state === 'not-run' && answer.reason === 'out-of-time';
    if (isFirst || !outOfTime) answers.set(check, answer);
  }
  for (const [check, answer] of answers) {
    const lost = due.day.equals(pass.night.newestDay) && lostDays.has(check);
    const written = await keep(pass, check, check, () =>
      writeDay(pass, due, check, answer, startedAt, lost),
    );
    // A transfer that is recorded or posted agrees from then on: never before its difference is kept.
    if (!written && check === 'seller-transfers') {
      missing = [];
      learnable = [];
    }
  }
  // The difference is stored and its seller held; now the books learn of the money.
  await recordTransfers(pass, learnable);
  for (const one of missing) {
    await attempt(pass, 'late-transfer', async () => {
      if (await postMissing(deps, context, one)) summary.posted += 1;
    });
  }
  const all = [...answers.values()];
  if (all.some(({ state }) => state === 'done')) summary.daysCompared += 1;
  if (day === 'unavailable') return 'stop';
  const reasons = all.map((answer) => (answer.state === 'not-run' ? answer.reason : null));
  if (reasons.some((reason) => reason !== null && stopsTheNight(reason))) return 'stop';
  return reasons.length > 0 && reasons.every((reason) => reason === 'provider-unavailable')
    ? 'silent'
    : 'compared';
}

interface JudgedAgain {
  readonly was: StoredDifference;
  readonly now: readonly FoundDifference[];
  readonly learnable: string | null;
}

/** Judges live differences again: the ones of payouts here, the others at payments. */
async function judgeAgain(
  pass: Pass,
  rows: readonly StoredDifference[],
): Promise<readonly JudgedAgain[]> {
  const { deps, context } = pass;
  const judged: JudgedAgain[] = [];
  const ofPayouts = rows.filter(({ kind }) => isPayoutKind(kind));
  if (ofPayouts.length > 0) {
    const compared = await comparePayouts(
      deps,
      context,
      ofPayouts.map(({ subjectRef }) => subjectRef),
    );
    const byPayout = new Map(
      compared === 'unavailable' ? [] : compared.map((one) => [one.payoutId, one.differences]),
    );
    for (const was of ofPayouts) {
      const now = byPayout.get(was.subjectRef);
      if (now !== undefined && now !== 'unknown') judged.push({ was, now, learnable: null });
    }
  }
  const atStripe = rows.filter(({ kind }) => !isPayoutKind(kind));
  for (let start = 0; start < atStripe.length; start += LOOK_AGAIN_AT_ONCE) {
    if (passed(pass, pass.deadline)) break;
    const chunk = atStripe.slice(start, start + LOOK_AGAIN_AT_ONCE);
    const answers = await deps.moneySource.lookAgain(context, chunk, pass.deadline);
    if (answers === 'unavailable') break;
    chunk.forEach((was, index) => {
      const answer = answers[index];
      if (answer === undefined || answer === 'unknown') return;
      judged.push({ was, now: answer.differences, learnable: answer.learnableTransfer });
    });
  }
  return judged;
}

/** The live differences this night has not seen yet: an older day's never come up by themselves. */
async function lookAgain(pass: Pass): Promise<void> {
  const { deps, context, night, summary } = pass;
  const { market } = context;
  const live = await deps.unitOfWork.run<readonly StoredDifference[], never>(
    market,
    async () => ok(await deps.moneyChecks.liveNotSeenSince(market, night.begins, LOOKED_AT_AGAIN)),
    { readOnly: true },
  );
  if (!live.ok || live.value.length === 0) return;
  const judged = await judgeAgain(pass, live.value);
  for (const check of MONEY_CHECKS) {
    const ofCheck = judged.filter(({ was }) => was.check === check);
    if (ofCheck.length === 0) continue;
    const written = await keep(pass, `${check} again`, check, async () => {
      const result = await deps.unitOfWork.run<Awaited<ReturnType<typeof writeFound>>, never>(
        market,
        async () =>
          ok(
            await writeFound(deps, context, {
              check,
              day: night.newestDay,
              found: ofCheck.flatMap(({ now }) => now),
              gone: ofCheck.map(({ was }) => was),
              at: deps.clock.now(),
            }),
          ),
        { timeoutMs: MAX_UNIT_TIMEOUT_MS },
      );
      if (!result.ok) return;
      summary.fresh += result.value.fresh;
      summary.heldSellers += result.value.heldSellers;
      summary.gone += ofCheck.filter(({ now }) => now.length === 0).length;
    });
    if (written) {
      const learnable = ofCheck.flatMap((one) => one.learnable ?? []);
      await recordTransfers(pass, [...new Set(learnable)]);
    }
  }
}

/** One pass of the nightly money check for one Market; safe to repeat and to overlap. */
export async function checkMoney(
  deps: MoneyCheckDependencies,
  context: CallContext,
): Promise<Result<MoneyCheckSummary, { readonly code: 'commission-payouts.money-check-failed' }>> {
  const { market } = context;
  const startedAt = deps.clock.now();
  const zone = deps.payoutPolicy.marketTimeZone(market);
  const night = nightOf(startedAt, zone);
  const pass: Pass = {
    deps,
    context,
    night,
    zone,
    deadline: startedAt.add(ASK_FOR),
    summary: {
      daysCompared: 0,
      checksNotRun: 0,
      found: 0,
      fresh: 0,
      gone: 0,
      heldSellers: 0,
      posted: 0,
      recorded: 0,
      failed: 0,
    },
  };
  const read = await deps.unitOfWork.run<
    { coverage: Coverage; firstDay: Temporal.PlainDate | null },
    never
  >(
    market,
    async () =>
      ok({
        coverage: await deps.moneyChecks.coverage(market),
        firstDay: await deps.moneyChecks.firstDay(market),
      }),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'commission-payouts.money-check-failed' });
  const { coverage, firstDay } = read.value;
  const lostDays = new Set(
    firstDay === null
      ? []
      : MONEY_CHECKS.filter((check) => hasLostDay(check, night, firstDay, coverage)),
  );

  const lastStart = startedAt.add(START_DAYS_FOR);
  let silentDays = 0;
  for (const [index, due] of dueDays(night, coverage).entries()) {
    if (passed(pass, lastStart)) break;
    const outcome = await checkDay(pass, due, lostDays, index === 0);
    silentDays = outcome === 'silent' ? silentDays + 1 : 0;
    if (outcome === 'stop' || silentDays === SILENT_DAYS) break;
  }
  if (!passed(pass, pass.deadline)) await lookAgain(pass);

  const { summary } = pass;
  if (Object.values(summary).some((count) => count > 0)) {
    logger.log({
      msg: 'commission-payouts.money-check',
      marketId: market.marketId,
      correlationId: context.correlationId,
      ...summary,
    });
  }
  // What was not written has no run: the next pass does it again. The job says that it failed.
  return summary.failed > 0 ? err({ code: 'commission-payouts.money-check-failed' }) : ok(summary);
}

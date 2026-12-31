import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type {
  MoneyCheckAnswer,
  MoneyCheckDay,
  MoneyCheckDayRequest,
  MoneyCheckNotRunReason,
  MoneyCheckRequestFailure,
  MoneySubject,
  MoneySubjectAnswer,
} from '../contracts/payments-money-check.facade';
import { MAX_MONEY_SUBJECTS } from '../contracts/payments-money-check.facade';
import {
  MONEY_CHECKS,
  type Judgement,
  type MoneyCheckName,
  type MoneyDifference,
} from '../domain/money-check';
import {
  disputeBook,
  feeBook,
  paymentBook,
  refundBook,
  transferBook,
  type Book,
} from './money-books';
import type { MoneyCheckDependencies } from './money-check-dependencies';
import { CheckStopped, StripeSession } from './money-check-session';
import { recordStripeTransfer } from './transfer-events';
import type { StripeMovement } from './ports/stripe-money-reader';

// The nightly comparison of our books with Stripe (accounting 1.3; docs/design/domain/payments.md
// 4.13). A day is read once from Stripe, as the movements of the platform's balance: money that
// really moved, with the time it moved, and also what a person did by hand in Stripe's dashboard.
// Each check then compares what moved with our rows, and our rows of the day with what moved.
//
// What does not agree in that first pass is only a suspicion. Both sides are read again by id before
// it is told, so a row that changed while the day was read is not a difference.

/** Pages of 100 movements one day may have. A day with more is not compared in part. */
export const MAX_MOVEMENT_PAGES = 200;
/** Objects read from Stripe one by one in one call. */
export const MAX_SINGLE_READS = 400;

const logger = new Logger('PaymentsMoneyCheck');

const NOT_RUN = (reason: MoneyCheckNotRunReason): MoneyCheckAnswer => ({
  state: 'not-run',
  reason,
});

const booksOf = (deps: MoneyCheckDependencies, context: CallContext, stripe: StripeSession) =>
  ({
    'seller-transfers': transferBook(deps, context, stripe),
    'buyer-payments': paymentBook(deps, context, stripe),
    refunds: refundBook(deps, context, stripe),
    'stripe-fees': feeBook(deps, context, stripe),
    disputes: disputeBook(deps, context, stripe),
  }) satisfies Record<MoneyCheckName, Book>;

/** Every movement of the window, or a stop: a day that is not known in full is not compared. */
async function readMovements(
  stripe: StripeSession,
  window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
): Promise<readonly StripeMovement[]> {
  const movements: StripeMovement[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_MOVEMENT_PAGES; page += 1) {
    const read = await stripe.movements(window, after);
    movements.push(...read.movements);
    if (read.next === null) return movements;
    after = read.next;
  }
  throw new CheckStopped('too-many');
}

interface ComparedDay {
  readonly answer: MoneyCheckAnswer;
  readonly moved: ReadonlySet<string>;
  readonly learnable: ReadonlySet<string>;
}

/** One check of the day, in both directions. */
async function compare(
  book: Book,
  stripe: StripeSession,
  movements: readonly StripeMovement[],
  window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
): Promise<ComparedDay> {
  /** Our rows whose own Stripe object moved: they need no second look from our side. */
  const matched = new Set<string>();
  const moved = new Set<string>();
  const learnable = new Set<string>();
  const differences: MoneyDifference[] = [];
  let compared = 0;
  const tell = (judged: Judgement) => {
    if (judged !== 'waiting') differences.push(...judged);
  };
  /** False when Stripe no longer has the very object it showed. */
  const lookAgain = async (id: string | null, ref: string | null): Promise<boolean> => {
    const compared = await book.judge(id, ref);
    if (compared === 'vanished') return false;
    tell(compared.judged);
    if (compared.learnable !== null) learnable.add(compared.learnable);
    return true;
  };
  for await (const batch of book.pairs(movements)) {
    for (const pair of batch) {
      compared += 1;
      if (pair.id !== null) {
        moved.add(pair.id);
        if (pair.isOwn) matched.add(pair.id);
      }
      const suspicion = await pair.judge();
      if (suspicion === 'waiting' || suspicion.length === 0) continue;
      // Past the bound on single reads, or when Stripe denies what it showed with the day, its side
      // is the one read with the day, moments ago.
      if (!stripe.maySingleRead() || !(await lookAgain(pair.id, pair.ref))) {
        tell(await pair.judgeAgain());
      }
    }
  }
  for await (const ids of book.idsOfDay(window)) {
    for (const id of ids) {
      if (matched.has(id)) continue;
      compared += 1;
      if (!stripe.maySingleRead()) throw new CheckStopped('too-many');
      await lookAgain(id, null);
    }
  }
  return { answer: { state: 'done', compared, differences }, moved, learnable };
}

/** Runs `work`; a stop is its reason, and any other error is told by its class only. */
async function orNotRun<T>(
  context: CallContext,
  check: MoneyCheckName | 'movements',
  work: () => Promise<T>,
): Promise<T | MoneyCheckNotRunReason> {
  try {
    return await work();
  } catch (failure) {
    if (failure instanceof CheckStopped) return failure.reason;
    logger.error({
      msg: 'payments.money-check.failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      check,
      error: failure instanceof Error ? failure.name : 'unknown',
    });
    return 'books-unavailable';
  }
}

const isWindow = (from: unknown, to: unknown, deadline: unknown): boolean =>
  from instanceof Temporal.Instant &&
  to instanceof Temporal.Instant &&
  deadline instanceof Temporal.Instant &&
  Temporal.Instant.compare(from, to) < 0;

export async function checkMoneyDay(
  deps: MoneyCheckDependencies,
  context: CallContext,
  request: MoneyCheckDayRequest,
): Promise<Result<MoneyCheckDay, MoneyCheckRequestFailure>> {
  const asked: readonly MoneyCheckName[] = request.checks;
  if (
    !isWindow(request.from, request.to, request.deadline) ||
    asked.length === 0 ||
    !asked.every((check) => MONEY_CHECKS.includes(check))
  ) {
    return err({ code: 'validation.failed' });
  }
  const window = { from: request.from, to: request.to };
  const stripe = new StripeSession(deps, request.deadline, MAX_SINGLE_READS);
  const due = MONEY_CHECKS.filter((check) => asked.includes(check));
  const checks: Partial<Record<MoneyCheckName, MoneyCheckAnswer>> = {};

  const movements = await orNotRun(context, 'movements', () => readMovements(stripe, window));
  if (typeof movements === 'string') {
    for (const check of due) checks[check] = NOT_RUN(movements);
    return ok({ checks, movedTransferKeys: [], learnableTransfers: [] });
  }
  const books = booksOf(deps, context, stripe);
  let movedTransferKeys: readonly string[] = [];
  let learnableTransfers: readonly string[] = [];
  for (const check of due) {
    const result = await orNotRun(context, check, () =>
      compare(books[check], stripe, movements, window),
    );
    if (typeof result === 'string') {
      checks[check] = NOT_RUN(result);
      continue;
    }
    checks[check] = result.answer;
    if (check === 'seller-transfers') {
      movedTransferKeys = [...result.moved];
      learnableTransfers = [...result.learnable];
    }
  }
  return ok({ checks, movedTransferKeys, learnableTransfers });
}

export async function lookAtMoneyAgain(
  deps: MoneyCheckDependencies,
  context: CallContext,
  request: { readonly subjects: readonly MoneySubject[]; readonly deadline: Temporal.Instant },
): Promise<Result<readonly MoneySubjectAnswer[], MoneyCheckRequestFailure>> {
  const { deadline } = request;
  const subjects: readonly MoneySubject[] = request.subjects;
  if (
    subjects.length > MAX_MONEY_SUBJECTS ||
    !(deadline instanceof Temporal.Instant) ||
    !subjects.every((subject) => MONEY_CHECKS.includes(subject?.check))
  ) {
    return err({ code: 'validation.failed' });
  }
  const stripe = new StripeSession(deps, deadline, MAX_SINGLE_READS);
  const books = booksOf(deps, context, stripe);
  const answers: MoneySubjectAnswer[] = [];
  for (const { check, kind, subjectType, subjectRef, providerRef } of subjects) {
    const compared = await orNotRun(context, check, () =>
      books[check].judge(subjectType === 'stripe-object' ? null : subjectRef, providerRef),
    );
    // An object that cannot be read now, or that Stripe no longer has, says nothing about what was
    // found on it before.
    const known =
      typeof compared !== 'string' &&
      compared.judged !== 'waiting' &&
      (kind === 'unreadable' ||
        compared.judged.every((difference) => difference.kind !== 'unreadable'));
    answers.push(
      known
        ? { state: 'judged', differences: compared.judged, learnableTransfer: compared.learnable }
        : { state: 'unknown' },
    );
  }
  return ok(answers);
}

/**
 * Records transfers of ours whose event never came, as the event would have done it: each is read
 * again from Stripe and matched. One that cannot be read now is found again by the next check.
 */
export async function recordMissedTransfers(
  deps: MoneyCheckDependencies,
  context: CallContext,
  request: { readonly transfers: readonly string[]; readonly deadline: Temporal.Instant },
): Promise<Result<{ readonly recorded: number }, MoneyCheckRequestFailure>> {
  const transfers: readonly string[] = request.transfers;
  if (
    transfers.length > MAX_MONEY_SUBJECTS ||
    !(request.deadline instanceof Temporal.Instant) ||
    !transfers.every((id) => typeof id === 'string' && /^tr_[A-Za-z0-9_]{1,200}$/.test(id))
  ) {
    return err({ code: 'validation.failed' });
  }
  let recorded = 0;
  for (const id of new Set(transfers)) {
    if (Temporal.Instant.compare(deps.clock.now(), request.deadline) >= 0) break;
    const applied = await recordStripeTransfer(deps, context, id, 'money-check');
    if (applied === 'retry') break;
    if (applied === 'transfer-recorded') recorded += 1;
  }
  return ok({ recorded });
}

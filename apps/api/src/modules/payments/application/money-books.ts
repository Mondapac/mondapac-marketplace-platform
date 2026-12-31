import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { ok, parseId } from '@mondapac/shared-kernel';
import type {
  CardPaymentFact,
  CardRefundFact,
  MoneyCheckCursor,
  MoneyCheckPage,
} from '../../ordering';
import type { FeeCharge } from '../domain/fee-charge';
import {
  judgeDispute,
  judgeFee,
  judgePayment,
  judgeRefund,
  judgeTransfer,
  unreadable,
  type Judgement,
  type MarketTags,
  type MoneyCheckName,
  type RowSubject,
  type StripeChargeFact,
  type StripeDisputeFact,
  type StripeFeeFact,
  type StripeRefundFact,
  type StripeTransferFact,
} from '../domain/money-check';
import { leaseExpired } from '../domain/transfer';
import type { MoneyCheckDependencies } from './money-check-dependencies';
import { CheckStopped, type StripeSession } from './money-check-session';
import type { DisputeRecord } from './ports/dispute-store';
import type { StripeMovement, StripeRead } from './ports/stripe-money-reader';
import type { TransferRecord } from './ports/transfer-store';

// The five books the money check compares with Stripe. Each knows which movements it covers, how a
// Stripe object names a row of ours and where the other side of a row is; the walk is the same.

interface Window {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/** Both sides read by id. */
export interface Compared {
  readonly judged: Judgement;
  /** The transfer whose event never came and that may be recorded the way its event would have. */
  readonly learnable: string | null;
}

/** A Stripe object of the day and the row of ours it names, if there is one. */
export interface Pair {
  readonly id: string | null;
  readonly ref: string;
  /** False for a second object under a row that names another one: the row's own is still looked for. */
  readonly isOwn: boolean;
  judge(): Promise<Judgement>;
  /** Again with our side read afresh and Stripe's as it was. */
  judgeAgain(): Promise<Judgement>;
}

export interface Book {
  /** Pairs what moved with our rows, a batch at a time. */
  pairs(movements: readonly StripeMovement[]): AsyncIterable<readonly Pair[]>;
  /** The ids of our rows whose money moved in the window, a page at a time. */
  idsOfDay(window: Window): AsyncIterable<readonly string[]>;
  /**
   * Both sides read afresh, by our id, by Stripe's, or both. `vanished`: Stripe showed this very
   * object before and now says it has none; that is a fault of the answer, not a fact about the money.
   */
  judge(id: string | null, ref: string | null): Promise<Compared | 'vanished'>;
}

interface BookSpec<S extends { readonly id: string }, O> {
  readonly check: MoneyCheckName;
  factOf(movement: StripeMovement): S | null;
  idOf(row: O): string;
  /** How a difference names the row. */
  subjectOf(row: O): RowSubject;
  /** Our rows that these objects name. */
  rowsNamedBy(facts: readonly S[]): Promise<readonly O[]>;
  /** The names of an object and of a row; the first name they share pairs them. */
  namesOf(fact: S): readonly string[];
  namesOfRow(row: O): readonly string[];
  rowOf(id: string): Promise<O | null>;
  /** The Stripe id a row carries. */
  refOfRow(row: O): string | null;
  /** The object by its own id; a movement (txn_) is read by the walk. */
  read(ref: string): Promise<StripeRead<S>>;
  idsOfDay(window: Window): AsyncIterable<readonly string[]>;
  judge(fact: S | null, row: O | null): Judgement | Promise<Judgement>;
  /** Whether this pair is a transfer whose event never came. */
  isLearnable?(fact: S, row: O): boolean;
}

const BATCH = 200;
const isMovement = (ref: string): boolean => ref.startsWith('txn_');

function bookOf<S extends { readonly id: string }, O>(
  spec: BookSpec<S, O>,
  deps: MoneyCheckDependencies,
  stripe: StripeSession,
): Book {
  /** The movement's object; `not-ours` when this book covers nothing of it. */
  const readMovement = async (
    ref: string,
  ): Promise<StripeRead<S> | { readonly kind: 'not-ours' }> => {
    const read = await deps.stripeMoney.movement(ref);
    if (read.kind !== 'found') return read;
    if (read.value.unreadableFor.includes(spec.check)) return { kind: 'unreadable' };
    const fact = spec.factOf(read.value);
    return fact === null ? { kind: 'not-ours' } : { kind: 'found', value: fact };
  };
  const isOwn = (fact: S, row: O): boolean => {
    const ref = spec.refOfRow(row);
    return ref === null || spec.namesOf(fact).includes(ref);
  };
  const ownerOf = (fact: S, byName: ReadonlyMap<string, O>): O | null => {
    for (const name of spec.namesOf(fact)) {
      const row = byName.get(name);
      if (row !== undefined) return row;
    }
    return null;
  };
  const index = (rows: readonly O[]) =>
    new Map(rows.flatMap((row) => spec.namesOfRow(row).map((name): [string, O] => [name, row])));
  const findOwner = async (fact: S) => ownerOf(fact, index(await spec.rowsNamedBy([fact])));

  return {
    async *pairs(movements) {
      const unknown = movements.filter((movement) => movement.unreadableFor.includes(spec.check));
      if (unknown.length > 0) {
        yield unknown.map(({ id }): Pair => {
          const judge = () => Promise.resolve([unreadable(spec.check, id)]);
          return { id: null, ref: id, isOwn: false, judge, judgeAgain: judge };
        });
      }
      // One object can move money twice in a day (a transfer and its return): it is judged once.
      const facts = [
        ...new Map(
          movements.flatMap((movement): [string, S][] => {
            const fact = spec.factOf(movement);
            return fact === null ? [] : [[fact.id, fact]];
          }),
        ).values(),
      ];
      for (let start = 0; start < facts.length; start += BATCH) {
        const batch = facts.slice(start, start + BATCH);
        const byName = index(await spec.rowsNamedBy(batch));
        yield batch.map((fact): Pair => {
          const row = ownerOf(fact, byName);
          return {
            id: row === null ? null : spec.idOf(row),
            ref: fact.id,
            isOwn: row !== null && isOwn(fact, row),
            judge: async () => spec.judge(fact, row),
            judgeAgain: async () => spec.judge(fact, await findOwner(fact)),
          };
        });
      }
    },
    idsOfDay: (window) => spec.idsOfDay(window),
    async judge(id, ref) {
      let row = id === null ? null : await spec.rowOf(id);
      let fact: S | null = null;
      const asked = ref ?? (row === null ? null : spec.refOfRow(row));
      if (asked !== null) {
        const read = await stripe.single<StripeRead<S> | { readonly kind: 'not-ours' }>(() =>
          isMovement(asked) ? readMovement(asked) : spec.read(asked),
        );
        if (read.kind === 'unreadable') {
          const subject = row === null ? null : spec.subjectOf(row);
          return { judged: [unreadable(spec.check, asked, subject)], learnable: null };
        }
        if (read.kind === 'found') fact = read.value;
        else if (read.kind === 'missing' && ref !== null) return 'vanished';
      }
      if (row === null && fact !== null) row = await findOwner(fact);
      const judged = await spec.judge(fact, row);
      const learnable =
        judged !== 'waiting' && fact !== null && row !== null && spec.isLearnable?.(fact, row);
      return { judged, learnable: learnable === true ? fact!.id : null };
    },
  };
}

/** Ordering's or our own answer, or the check stops: a book that is not read says nothing. */
function must<T>(result: Result<T, unknown>): T {
  if (!result.ok) throw new CheckStopped('books-unavailable');
  return result.value;
}

/** The ids of a day, page after page, with the cursor of the last page. */
async function* pagesOf<T>(
  read: (after: MoneyCheckCursor | null) => Promise<MoneyCheckPage<T>>,
  idOf: (item: T) => string,
): AsyncGenerator<readonly string[]> {
  let after: MoneyCheckCursor | null = null;
  do {
    const page: MoneyCheckPage<T> = await read(after);
    yield page.items.map(idOf);
    after = page.next;
  } while (after !== null);
}

const PAGE = 500;

/** Rows read `PAGE` at a time as a page with its cursor. */
function pageOf<T extends { readonly id: string }>(
  rows: readonly T[],
  at: (row: T) => Temporal.Instant,
): MoneyCheckPage<T> {
  const last = rows.length === PAGE ? rows.at(-1) : undefined;
  return { items: rows, next: last === undefined ? null : { at: at(last), id: last.id } };
}

const tagsOf = (deps: MoneyCheckDependencies, context: CallContext): MarketTags => ({
  own: context.market.marketId,
  isConfigured: (marketId) => deps.policy.isMarket(marketId),
});

const reading = async <T>(
  deps: MoneyCheckDependencies,
  context: CallContext,
  read: () => Promise<T>,
): Promise<T> =>
  must(
    await deps.unitOfWork.run<T, never>(context.market, async () => ok(await read()), {
      readOnly: true,
    }),
  );

/** What buyers paid by card, against ordering's orders. */
export function paymentBook(
  deps: MoneyCheckDependencies,
  context: CallContext,
  stripe: StripeSession,
): Book {
  const tags = tagsOf(deps, context);
  const named = async (ids: readonly string[], providerRefs: readonly string[]) =>
    must(await deps.orderMoney.cardPayments(context, { ids, providerRefs }));
  return bookOf<StripeChargeFact, CardPaymentFact>(
    {
      check: 'buyer-payments',
      factOf: ({ cause }) => (cause.kind === 'charge' ? cause.charge : null),
      idOf: (row) => row.orderId,
      subjectOf: ({ orderId }) => ({
        subjectType: 'order',
        subjectRef: orderId,
        sellerIds: [],
        orderId,
      }),
      rowsNamedBy: (facts) =>
        named(
          [],
          facts.flatMap(({ paymentIntentId }) => paymentIntentId ?? []),
        ),
      namesOf: ({ paymentIntentId }) => (paymentIntentId === null ? [] : [paymentIntentId]),
      namesOfRow: ({ paymentIntentId }) => (paymentIntentId === null ? [] : [paymentIntentId]),
      rowOf: async (id) => (await named([id], []))[0] ?? null,
      refOfRow: ({ paymentIntentId }) => paymentIntentId,
      read: (ref) => deps.stripeMoney.charge(ref),
      async *idsOfDay(window) {
        for (const group of ['confirmed', 'unconfirmed'] as const) {
          yield* pagesOf(
            async (after) =>
              must(await deps.orderMoney.cardPaymentsOfDay(context, { window, after, group })),
            (row) => row.orderId,
          );
        }
      },
      judge: (fact, row) => judgePayment(fact, row, tags),
    },
    deps,
    stripe,
  );
}

/** What went back to cards, against ordering's refunds. */
export function refundBook(
  deps: MoneyCheckDependencies,
  context: CallContext,
  stripe: StripeSession,
): Book {
  const tags = tagsOf(deps, context);
  const named = async (ids: readonly string[], providerRefs: readonly string[]) =>
    must(await deps.orderMoney.cardRefunds(context, { ids, providerRefs }));
  return bookOf<StripeRefundFact, CardRefundFact>(
    {
      check: 'refunds',
      factOf: ({ cause }) => (cause.kind === 'refund' ? cause.refund : null),
      idOf: (row) => row.refundId,
      subjectOf: ({ refundId, orderId }) => ({
        subjectType: 'refund',
        subjectRef: refundId,
        sellerIds: [],
        orderId,
      }),
      rowsNamedBy: (facts) =>
        named(
          // A tag that is not an id of ours was not written by us.
          facts.flatMap(({ refundTag }) =>
            refundTag !== null && parseId(refundTag).ok ? [refundTag] : [],
          ),
          facts.map(({ id }) => id),
        ),
      namesOf: ({ id, refundTag }) => (refundTag === null ? [id] : [id, refundTag]),
      namesOfRow: ({ refundId, stripeRefundId }) =>
        stripeRefundId === null ? [refundId] : [stripeRefundId, refundId],
      rowOf: async (id) => (await named([id], []))[0] ?? null,
      refOfRow: ({ stripeRefundId }) => stripeRefundId,
      read: (ref) => deps.stripeMoney.refund(ref),
      idsOfDay: (window) =>
        pagesOf(
          async (after) => must(await deps.orderMoney.cardRefundsOfDay(context, { window, after })),
          (row) => row.refundId,
        ),
      judge: (fact, row) => judgeRefund(fact, row, tags),
    },
    deps,
    stripe,
  );
}

/** Whether Stripe's transfer is the very one the row asked for. */
const isExact = (fact: StripeTransferFact, row: TransferRecord, market: string): boolean =>
  fact.key === row.instructionKey &&
  fact.marketId === market &&
  fact.destination === row.accountRef &&
  fact.amountMinor === row.amountMinor &&
  fact.currency.toUpperCase() === row.currency &&
  (row.providerTransferRef === null || row.providerTransferRef === fact.id);

/** What was sent to sellers, against our transfers. */
export function transferBook(
  deps: MoneyCheckDependencies,
  context: CallContext,
  stripe: StripeSession,
): Book {
  const { market } = context;
  const tags = tagsOf(deps, context);
  return bookOf<StripeTransferFact, TransferRecord>(
    {
      check: 'seller-transfers',
      factOf: ({ cause }) => (cause.kind === 'transfer' ? cause.transfer : null),
      idOf: (row) => row.instructionKey,
      subjectOf: ({ instructionKey, sellerId }) => ({
        subjectType: 'payout',
        subjectRef: instructionKey,
        sellerIds: sellerId === null ? [] : [sellerId],
        orderId: null,
      }),
      rowsNamedBy: (facts) =>
        reading(deps, context, async () => [
          ...(await deps.transfers.findManyByKey(
            market,
            facts.flatMap(({ key }) => key ?? []),
          )),
          ...(await deps.transfers.findManyByProviderRef(
            market,
            facts.map(({ id }) => id),
          )),
        ]),
      namesOf: ({ id, key }) => (key === null ? [id] : [key, id]),
      namesOfRow: ({ instructionKey, providerTransferRef }) =>
        providerTransferRef === null ? [instructionKey] : [instructionKey, providerTransferRef],
      rowOf: (key) => reading(deps, context, () => deps.transfers.findByKey(market, key)),
      refOfRow: ({ providerTransferRef }) => providerTransferRef,
      read: (ref) => deps.stripeMoney.transfer(ref),
      idsOfDay: (window) =>
        pagesOf(
          async (after) =>
            pageOf(
              await reading(deps, context, () =>
                deps.transfers.executedIn(market, window, after, PAGE),
              ),
              (row) => row.executedAt!,
            ),
          (row) => row.instructionKey,
        ),
      async judge(fact, row) {
        // The send is still in flight: its own answer decides, not this check.
        if (row?.state === 'sending' && !leaseExpired(row.leaseUntil, deps.clock.now())) {
          return 'waiting';
        }
        // Whose account the money went to is asked of our own rows, never of Stripe.
        const seller =
          fact === null || fact.destination === row?.accountRef
            ? null
            : await reading(deps, context, () => deps.accounts.findByRef(market, fact.destination));
        return judgeTransfer(fact, row, seller?.sellerId ?? null, tags);
      },
      // The event that should have told us never came. Only the very transfer we asked for may be
      // recorded, and only once the difference is stored: commission-payouts asks for it then.
      isLearnable(fact, row) {
        const unknownHere =
          row.state === 'sending' || (row.state === 'abandoned' && row.sendCount === 1);
        const returnedSince =
          row.state === 'executed' && fact.amountReversedMinor > row.reversedMinor;
        return (unknownHere || returnedSince) && isExact(fact, row, market.marketId);
      },
    },
    deps,
    stripe,
  );
}

/** What Stripe kept as fees on payments and disputes, against our fee charges. */
export function feeBook(
  deps: MoneyCheckDependencies,
  context: CallContext,
  stripe: StripeSession,
): Book {
  const { market } = context;
  const tags = tagsOf(deps, context);
  const named = (ids: readonly string[], providerRefs: readonly string[]) =>
    reading(deps, context, () => deps.fees.chargesNamed(market, { ids, providerRefs }));
  return bookOf<StripeFeeFact, FeeCharge>(
    {
      check: 'stripe-fees',
      factOf: ({ fee }) => fee,
      idOf: (row) => row.id,
      subjectOf: ({ id, orderId }) => ({
        subjectType: 'fee',
        subjectRef: id,
        sellerIds: [],
        orderId,
      }),
      rowsNamedBy: (facts) =>
        named(
          [],
          facts.map(({ id }) => id),
        ),
      namesOf: ({ id }) => [id],
      namesOfRow: ({ providerBalanceTxnRef }) => [providerBalanceTxnRef],
      rowOf: async (id) => (await named([id], []))[0] ?? null,
      refOfRow: ({ providerBalanceTxnRef }) => providerBalanceTxnRef,
      // A fee is only ever named by its movement.
      read: () => Promise.resolve({ kind: 'unreadable' }),
      idsOfDay: (window) =>
        pagesOf(
          async (after) =>
            pageOf(
              await reading(deps, context, () => deps.fees.chargesIn(market, window, after, PAGE)),
              (row) => row.chargedAt,
            ),
          (row) => row.id,
        ),
      judge: (fact, row) => judgeFee(fact, row, tags),
    },
    deps,
    stripe,
  );
}

/** What the bank took for a dispute and gave back, against our disputes. */
export function disputeBook(
  deps: MoneyCheckDependencies,
  context: CallContext,
  stripe: StripeSession,
): Book {
  const { market } = context;
  const tags = tagsOf(deps, context);
  return bookOf<StripeDisputeFact, DisputeRecord>(
    {
      check: 'disputes',
      factOf: ({ cause }) => (cause.kind === 'dispute' ? cause.dispute : null),
      idOf: (row) => row.id,
      subjectOf: ({ id, orderId }) => ({
        subjectType: 'dispute',
        subjectRef: id,
        sellerIds: [],
        orderId,
      }),
      rowsNamedBy: (facts) =>
        reading(deps, context, () =>
          deps.disputes.findByRefs(
            market,
            facts.map(({ id }) => id),
          ),
        ),
      namesOf: ({ id }) => [id],
      namesOfRow: ({ providerDisputeId }) => [providerDisputeId],
      rowOf: async (id) =>
        (await reading(deps, context, () => deps.disputes.findMany(market, [id])))[0] ?? null,
      refOfRow: ({ providerDisputeId }) => providerDisputeId,
      read: (ref) => deps.stripeMoney.dispute(ref),
      async *idsOfDay(window) {
        for (const move of ['withdrawn', 'reinstated'] as const) {
          yield* pagesOf(
            async (after) =>
              pageOf(
                await reading(deps, context, () =>
                  deps.disputes.movedIn(market, move, window, after, PAGE),
                ),
                (row) => (move === 'withdrawn' ? row.fundsWithdrawnAt! : row.fundsReinstatedAt!),
              ),
            (row) => row.id,
          );
        }
      },
      judge: (fact, row) => judgeDispute(fact, row, tags),
    },
    deps,
    stripe,
  );
}

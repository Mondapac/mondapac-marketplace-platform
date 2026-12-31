import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type {
  CardPaymentFact,
  CardPaymentsOfDayRequest,
  CardRefundFact,
  MoneyCheckDayRequest,
  MoneyCheckNamedRequest,
  OrderingMoneyCheckFacade,
} from '../../src/modules/ordering';
import type { StripeGet } from '../../src/modules/payments/infrastructure/stripe-intent-reader';

type Json = Record<string, unknown>;

/**
 * As much of Stripe's REST API as the money check reads, over objects a spec puts in: balance
 * transactions in pages with their source, and every object by its id.
 */
export class FakeStripeBooks {
  readonly objects = new Map<string, Json>();
  readonly transactions: Json[] = [];
  readonly calls: string[] = [];
  pageSize = 2;
  /** Answers instead of the books while set: a status, by the start of the path. */
  readonly failing = new Map<string, number>();

  put(object: Json): Json {
    this.objects.set(String(object.id), object);
    return object;
  }

  /** The object `source` moves the platform's balance at `at`. */
  move(type: string, source: Json | null, at: Temporal.Instant, fields: Json = {}): Json {
    if (source !== null) this.put(source);
    const transaction = {
      id: `txn_${this.transactions.length + 1}`,
      object: 'balance_transaction',
      type,
      created: Math.floor(at.epochMilliseconds / 1000),
      currency: source?.currency ?? 'aud',
      fee: 0,
      source: source === null ? null : source.id,
      ...fields,
    };
    this.transactions.push(transaction);
    return transaction;
  }

  readonly fetch: StripeGet = (address, init) => {
    const url = new URL(address);
    const path = url.pathname.replace('/v1/', '');
    this.calls.push(`${init.method} ${path}`);
    const missing = { error: { code: 'resource_missing', message: 'secret text' } };
    const answer = (status: number, body: unknown = { error: { message: 'secret text' } }) =>
      Promise.resolve({ status, json: () => Promise.resolve(structuredClone(body)) });
    for (const [start, status] of this.failing) if (path.startsWith(start)) return answer(status);
    if (path === 'balance_transactions') {
      const from = Number(url.searchParams.get('created[gte]'));
      const to = Number(url.searchParams.get('created[lt]'));
      const all = this.transactions
        .filter(({ created }) => Number(created) >= from && Number(created) < to)
        .reverse();
      const after = url.searchParams.get('starting_after');
      const start = after === null ? 0 : all.findIndex(({ id }) => id === after) + 1;
      const page = all.slice(start, start + this.pageSize);
      return answer(200, {
        object: 'list',
        data: page.map((transaction) => this.expanded(transaction)),
        has_more: all.length > start + page.length,
      });
    }
    const id = path.split('/')[1]!;
    const object =
      this.objects.get(id) ?? this.transactions.find((transaction) => transaction.id === id);
    return object === undefined ? answer(404, missing) : answer(200, this.expanded(object));
  };

  private expanded(object: Json): Json {
    const copy: Json = { ...object };
    for (const field of ['source', 'payment_intent', 'latest_charge']) {
      const inner = typeof copy[field] === 'string' ? this.objects.get(copy[field]) : undefined;
      if (inner === undefined) continue;
      // Stripe expands what was asked for only; two levels are enough here.
      copy[field] =
        field === 'source'
          ? this.expanded(inner)
          : { ...inner, latest_charge: undefined, payment_intent: inner.payment_intent };
    }
    return copy;
  }
}

/** What `FakeOrderMoney` throws when it is down. No bare digits: a log line starts with the process id. */
export const ORDERS_DOWN_TEXT = 'a text with a card number in it';

/** Ordering's books as the money check asks them. */
export class FakeOrderMoney implements OrderingMoneyCheckFacade {
  readonly payments: (CardPaymentFact & {
    readonly at: Temporal.Instant;
    readonly group?: string;
  })[] = [];
  readonly refunds: (CardRefundFact & { readonly at: Temporal.Instant })[] = [];
  /** While true every read is refused. */
  down = false;

  cardPaymentsOfDay(_context: CallContext, { window, group }: CardPaymentsOfDayRequest) {
    return this.answer({
      items: this.payments
        .filter((row) => within(row.at, window) && (row.group ?? 'confirmed') === group)
        .filter((row) => row.cardMinor > 0n),
      next: null,
    });
  }
  cardPayments(_context: CallContext, { ids, providerRefs }: MoneyCheckNamedRequest) {
    return this.answer(
      this.payments.filter(
        (row) =>
          ids.includes(row.orderId) ||
          (row.paymentIntentId !== null && providerRefs.includes(row.paymentIntentId)),
      ),
    );
  }
  cardRefundsOfDay(_context: CallContext, { window }: MoneyCheckDayRequest) {
    return this.answer({
      items: this.refunds.filter((row) => within(row.at, window) && row.cardState === 'succeeded'),
      next: null,
    });
  }
  cardRefunds(_context: CallContext, { ids, providerRefs }: MoneyCheckNamedRequest) {
    return this.answer(
      this.refunds.filter(
        (row) =>
          ids.includes(row.refundId) ||
          (row.stripeRefundId !== null && providerRefs.includes(row.stripeRefundId)),
      ),
    );
  }
  private answer<T>(value: T) {
    return this.down ? Promise.reject(new Error(ORDERS_DOWN_TEXT)) : Promise.resolve(ok(value));
  }
}

const within = (
  at: Temporal.Instant,
  { from, to }: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
): boolean => Temporal.Instant.compare(at, from) >= 0 && Temporal.Instant.compare(at, to) < 0;

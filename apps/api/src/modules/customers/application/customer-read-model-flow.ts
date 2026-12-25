import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { RULE_DAYS_MAX } from '../domain/customer-group-rule';
import type {
  CustomerDirectoryEntry,
  CustomerOrderFacts,
  CustomerOrderMark,
  CustomerStatsEntry,
} from '../domain/customer-read-models';
import type { DirectoryRecordPeer, OrderStatsPeer } from './ports/customer-read-model-peers';
import type { ReadModelDependencies } from './read-model-dependencies';

export type ReadModelFailure =
  /** A peer could not answer: the caller retries (an event delivery throws, the job logs). */
  { readonly code: 'customers.unavailable' } | { readonly code: 'validation.failed' };

const DIRECTORY_PAGE = 200;
const ORDER_ACCOUNT_PAGE = 200;
/** Identity answers at most 100 ids per read. */
const SWEEP_PAGE = 100;
/** The most pages one reconcile run walks per phase (40,000 customers); the next night continues from the start, so a Market this size is reconciled by the events. */
const MAX_PAGES = 200;

/** Marks and orders older than the longest window of a rule are not kept. */
const FACTS_KEPT_HOURS = RULE_DAYS_MAX * 24;
/** Shipping keeps a quote for about a day; an older order's is not asked for. */
const QUOTES_ASKED_HOURS = 3 * 24;

function toDirectoryEntry(record: DirectoryRecordPeer): CustomerDirectoryEntry {
  return {
    accountId: record.accountId,
    email: record.email,
    displayName: record.displayName,
    status: record.status,
    emailVerified: record.emailVerifiedAt !== null,
    signedUpAt: record.signedUpAt,
  };
}

/**
 * What the account's orders say for the rule-based groups (marketing plan PR 5.2): when they
 * ordered, the ServiceAreas they had delivered to and the categories they bought from, as codes and
 * ids. A peer that cannot answer fails the whole sync, so the event is delivered again while
 * shipping still has the quote; a goods or an area nobody can tell any more is simply left out.
 */
async function orderFactsOf(
  deps: ReadModelDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<Result<CustomerOrderFacts, ReadModelFailure>> {
  const read = await deps.ordering.customerAudienceFacts(context, accountId);
  if (!read.ok) return err({ code: 'customers.unavailable' });
  const { orderedAt, offers, deliveryQuotes } = read.value;
  const marks = new Map<string, CustomerOrderMark>();
  const add = (mark: CustomerOrderMark) => {
    const key = `${mark.kind}:${mark.key}`;
    const seen = marks.get(key);
    if (
      seen === undefined ||
      seen.lastOrderedAt.epochMilliseconds < mark.lastOrderedAt.epochMilliseconds
    ) {
      marks.set(key, mark);
    }
  };

  const asked = deps.clock.now().subtract({ hours: QUOTES_ASKED_HOURS }).epochMilliseconds;
  const quotes = deliveryQuotes.filter((quote) => quote.orderedAt.epochMilliseconds >= asked);
  if (quotes.length > 0) {
    const areas = await deps.shipping.deliveryServiceAreas(context, {
      quoteIds: quotes.map((quote) => quote.quoteId),
    });
    if (!areas.ok) return err({ code: 'customers.unavailable' });
    for (const quote of quotes) {
      const code = areas.value.get(quote.quoteId);
      if (code !== undefined) add({ kind: 'area', key: code, lastOrderedAt: quote.orderedAt });
    }
  }

  if (offers.length > 0) {
    const units = await deps.catalog.offerSellUnits(
      context,
      offers.map((offer) => offer.offerId),
    );
    if (!units.ok) return err({ code: 'customers.unavailable' });
    const products = [...new Set([...units.value.values()].map((unit) => unit.productId))];
    const groups =
      products.length === 0
        ? ok(new Map<Id<'Product'>, { readonly categoryIds: readonly Id<'Category'>[] }>())
        : await deps.catalog.productGroups(context, products);
    if (!groups.ok) return err({ code: 'customers.unavailable' });
    for (const offer of offers) {
      const product = units.value.get(offer.offerId)?.productId;
      const categories = product === undefined ? [] : groups.value.get(product)?.categoryIds;
      for (const categoryId of categories ?? [])
        add({ kind: 'category', key: categoryId, lastOrderedAt: offer.orderedAt });
    }
  }
  return ok({ accountId, orderedAt, marks: [...marks.values()] });
}

/**
 * Brings one customer's read model rows in line with their owners: the account is read from
 * `identity`, the order totals from `ordering` and the facts of the rule-based groups from
 * `ordering`, `catalog` and `shipping`, all before any unit opens, and the rows are written in one
 * unit. The write replaces, never increments, so a repeated or late event changes
 * nothing. An account `identity` no longer has (erased) loses every row; stats are kept only for an
 * account with a directory row. With a `delivery` the unit is the subscriber's once-only unit.
 */
export async function syncCustomer(
  deps: ReadModelDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  delivery: EventDelivery | null,
): Promise<Result<{ readonly kept: boolean }, ReadModelFailure>> {
  const records = await deps.identity.customerDirectoryRecords(context, [accountId]);
  if (!records.ok) return err({ code: 'customers.unavailable' });
  const record = records.value.find((candidate) => candidate.accountId === accountId) ?? null;

  let stats: CustomerStatsEntry | null = null;
  let facts: CustomerOrderFacts | null = null;
  let factsMissing = false;
  if (record !== null) {
    const totals = await deps.ordering.customerOrderStats(context, accountId);
    if (!totals.ok) return err({ code: 'customers.unavailable' });
    stats = {
      accountId,
      firstOrderAt: totals.value.firstOrderAt,
      lastOrderAt: totals.value.lastOrderAt,
      orderCount: totals.value.orderCount,
      spentMinor: totals.value.spentMinor ?? 0n,
      currency: totals.value.currency,
      refundCount: totals.value.refundCount,
      refundedMinor: totals.value.refundedMinor,
    };
    if (stats.orderCount > 0) {
      const read = await orderFactsOf(deps, context, accountId);
      if (read.ok) facts = read.value;
      else factsMissing = true;
    }
  }

  const work = async (): Promise<Result<{ readonly kept: boolean }, ReadModelFailure>> => {
    const now = deps.clock.now();
    if (record === null || stats === null) {
      await deps.readModels.removeAllOf(context.market, accountId);
      return ok({ kept: false });
    }
    await deps.readModels.upsertDirectory(context.market, toDirectoryEntry(record), now);
    await deps.readModels.upsertStats(context.market, stats, now);
    if (facts !== null) {
      const keepSince = now.subtract({ hours: FACTS_KEPT_HOURS });
      await deps.readModels.recordOrderFacts(context.market, facts, keepSince);
    }
    return ok({ kept: true });
  };
  if (factsMissing) {
    // What is known is written at once, outside the once-only unit: a customer who just ordered must
    // not stay "never ordered" while catalog or shipping is down. The failure still asks for a retry.
    const known = await deps.unitOfWork.run(context.market, work);
    if (known.ok) await removeIfErased(deps, context, accountId);
    return known.ok ? err({ code: 'customers.unavailable' }) : known;
  }
  const written =
    delivery === null
      ? await deps.unitOfWork.run(context.market, work)
      : await deps.unitOfWork
          .runOnce(context.market, delivery, work)
          .then((handled) =>
            handled.ok ? ok(handled.value.handled ? handled.value.value : { kept: true }) : handled,
          );
  if (!written.ok || !written.value.kept) return written;
  const removed = await removeIfErased(deps, context, accountId);
  return removed === null ? written : removed;
}

/**
 * An erasure can commit between the reads of a sync and its write: look again, and remove what an
 * erased account left behind. The daily sweep closes what this narrower window still leaves. Null
 * when the account is there (or nobody can say).
 */
async function removeIfErased(
  deps: ReadModelDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<Result<{ readonly kept: boolean }, ReadModelFailure> | null> {
  const again = await deps.identity.customerDirectoryRecords(context, [accountId]);
  if (!again.ok || again.value.some((candidate) => candidate.accountId === accountId)) return null;
  return deps.unitOfWork.run(context.market, async () => {
    await deps.readModels.removeAllOf(context.market, accountId);
    return ok({ kept: false });
  });
}

/** The account that paid a confirmed order, through `ordering`. */
export async function accountOfOrder(
  deps: { readonly ordering: OrderStatsPeer },
  context: CallContext,
  orderId: string,
): Promise<Result<Id<'Account'> | null, ReadModelFailure>> {
  const notice = await deps.ordering.orderNotice(context, orderId);
  if (notice.ok) return ok(notice.value.accountId);
  // An order that is gone has no customer to refresh; anything else is worth a retry.
  return notice.error.code.endsWith('not-found')
    ? ok(null)
    : err({ code: 'customers.unavailable' });
}

/** The account a refund went back to, through `ordering`. */
export async function accountOfRefund(
  deps: { readonly ordering: OrderStatsPeer },
  context: CallContext,
  orderId: string,
  refundId: string,
): Promise<Result<Id<'Account'> | null, ReadModelFailure>> {
  const notice = await deps.ordering.refundNotice(context, { orderId, refundId });
  if (notice.ok) return ok(notice.value.accountId);
  return notice.error.code.endsWith('not-found')
    ? ok(null)
    : err({ code: 'customers.unavailable' });
}

export interface ReconcileCounts {
  readonly directoryRows: number;
  readonly customersWithOrders: number;
  /** Customers whose sync failed; the run goes on past them and the next run tries again. */
  readonly failed: number;
  /** Rows removed because identity no longer has the account. */
  readonly swept: number;
}

/**
 * The one-off backfill and the nightly reconcile in one run: every customer account `identity`
 * has gets its directory row (a keyset walk), then every account with a confirmed order gets its
 * stats refreshed. Safe to run twice and concurrently: every write replaces.
 */
export async function reconcileReadModels(
  deps: ReadModelDependencies,
  context: CallContext,
): Promise<Result<ReconcileCounts, ReadModelFailure>> {
  let directoryRows = 0;
  let after: Id<'Account'> | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const rows = await deps.identity.customerDirectoryPage(context, {
      after,
      limit: DIRECTORY_PAGE,
    });
    if (!rows.ok) return err({ code: 'customers.unavailable' });
    if (rows.value.length === 0) break;
    const written = await deps.unitOfWork.run<number, ReadModelFailure>(
      context.market,
      async () => {
        const now = deps.clock.now();
        for (const record of rows.value) {
          await deps.readModels.upsertDirectory(context.market, toDirectoryEntry(record), now);
          // A customer who never ordered is not synced below: give them the all-zero stats row.
          await deps.readModels.ensureStats(context.market, record.accountId, now);
        }
        return ok(rows.value.length);
      },
    );
    if (!written.ok) return written;
    directoryRows += written.value;
    after = rows.value[rows.value.length - 1]!.accountId;
    if (rows.value.length < DIRECTORY_PAGE) break;
  }

  // Rows of accounts identity no longer has (an erasure that raced a sync): ask identity about
  // each page of our own ids and remove the absent ones.
  let swept = 0;
  after = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const ids = await deps.unitOfWork.run<readonly Id<'Account'>[], ReadModelFailure>(
      context.market,
      async () => ok(await deps.readModels.directoryIds(context.market, after, SWEEP_PAGE)),
      { readOnly: true },
    );
    if (!ids.ok) return ids;
    if (ids.value.length === 0) break;
    const present = await deps.identity.customerDirectoryRecords(context, ids.value);
    if (!present.ok) return err({ code: 'customers.unavailable' });
    const known = new Set(present.value.map((record) => record.accountId));
    const gone = ids.value.filter((accountId) => !known.has(accountId));
    if (gone.length > 0) {
      const removed = await deps.unitOfWork.run<number, ReadModelFailure>(
        context.market,
        async () => {
          for (const accountId of gone)
            await deps.readModels.removeAllOf(context.market, accountId);
          return ok(gone.length);
        },
      );
      if (!removed.ok) return removed;
      swept += removed.value;
    }
    after = ids.value[ids.value.length - 1]!;
    if (ids.value.length < SWEEP_PAGE) break;
  }

  let customersWithOrders = 0;
  let failed = 0;
  after = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const accounts = await deps.ordering.customerOrderAccounts(context, {
      after,
      limit: ORDER_ACCOUNT_PAGE,
    });
    if (!accounts.ok) return err({ code: 'customers.unavailable' });
    if (accounts.value.accountIds.length === 0) break;
    for (const accountId of accounts.value.accountIds) {
      // A unit that throws (a database error, a timeout) is this customer's failure, not the run's.
      const synced = await syncCustomer(deps, context, accountId, null).catch(() => null);
      if (synced?.ok === true) customersWithOrders += 1;
      else failed += 1;
    }
    after = accounts.value.accountIds[accounts.value.accountIds.length - 1]!;
    if (accounts.value.accountIds.length < ORDER_ACCOUNT_PAGE) break;
  }
  // Last, so a slow delete never keeps the totals from being reconciled. A year is the longest a
  // condition looks back: facts of customers no event syncs go too.
  const keepSince = deps.clock.now().subtract({ hours: FACTS_KEPT_HOURS });
  const dropped = await deps.unitOfWork.run<null, ReadModelFailure>(
    context.market,
    async () => {
      await deps.readModels.dropOrderFactsBefore(context.market, keepSince);
      return ok(null);
    },
    { timeoutMs: 30_000 },
  );
  if (!dropped.ok) return dropped;
  return ok({ directoryRows, customersWithOrders, failed, swept });
}

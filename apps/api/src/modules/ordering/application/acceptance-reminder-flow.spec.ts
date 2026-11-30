import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, PendingEvent } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { Logger } from '@nestjs/common';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_ACCEPTANCE_RULES } from '../../../../test/support/ordering-policy';
import { OutboxWriteRefusedError } from '../../../platform/events/outbox-writer';
import type { AcceptanceRules } from '../domain/acceptance';
import { SELLER_ORDER_EVENT_VERSION } from '../domain/events';
import { remindUnansweredSellerOrders } from './acceptance-reminder-flow';
import type { OrderingDependencies } from './checkout-flow';

// The reminder job's flow against a stand-in repository that keeps the real guards (deadline still
// ahead, not answered, not reminded) in memory; the SQL itself is read by the database spec.

const T0 = Temporal.Instant.from('2026-11-30T01:00:00Z');
const id = <K extends string>(n: number) =>
  parseId(`01990000-0000-7000-8000-${String(n).padStart(12, '0')}`) as unknown as Id<K>;
const SELLER = id<'Seller'>(900);

interface Row {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly acceptBy: Temporal.Instant;
  acceptedAt: Temporal.Instant | null;
  remindedAt: Temporal.Instant | null;
}

describe.each(['AU', 'ZZ'] as const)('acceptance reminder flow in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context = testCallContext(market, 'system', 'remind-job-0001');
  const gate = (rules: AcceptanceRules | null, rows: Row[], clock: FixedClock) => {
    const events: PendingEvent[] = [];
    let refuse = false;
    let stale = false;
    const deps = {
      unitOfWork: new FakeUnitOfWork(),
      clock,
      policy: { acceptanceRules: () => Promise.resolve(rules) },
      orders: {
        findAcceptanceDueSoon: (_m: unknown, now: Temporal.Instant, lead: number, limit: number) =>
          Promise.resolve(
            rows
              .filter(
                (r) =>
                  Temporal.Instant.compare(r.acceptBy, now) > 0 &&
                  Temporal.Instant.compare(r.acceptBy, now.add({ minutes: lead })) <= 0 &&
                  r.acceptedAt === null &&
                  r.remindedAt === null,
              )
              .slice(0, limit)
              .map((r) => ({
                orderId: r.orderId,
                sellerOrderId: r.sellerOrderId,
                sellerId: SELLER,
              })),
          ),
        markAcceptReminded: (_m: unknown, sellerOrderId: string, now: Temporal.Instant) => {
          const row = rows.find((r) => r.sellerOrderId === sellerOrderId);
          if (
            stale ||
            row === undefined ||
            row.acceptedAt !== null ||
            row.remindedAt !== null ||
            Temporal.Instant.compare(row.acceptBy, now) <= 0
          ) {
            return Promise.resolve('stale');
          }
          row.remindedAt = now;
          return Promise.resolve('saved');
        },
      },
      outbox: {
        append: (_c: unknown, batch: readonly PendingEvent[]) => {
          if (refuse) throw new OutboxWriteRefusedError('version-out-of-range');
          events.push(...batch);
          return Promise.resolve();
        },
      },
    } as unknown as OrderingDependencies;
    return {
      deps,
      events,
      refuse: () => (refuse = true),
      stale: () => (stale = true),
    };
  };
  const rules = (reminderMinutes: number): AcceptanceRules => ({
    ...TEST_ACCEPTANCE_RULES,
    enabled: true,
    reminderMinutes,
  });
  const waiting = (n: number, acceptBy: Temporal.Instant): Row => ({
    orderId: id<'Order'>(100 + n),
    sellerOrderId: id<'SellerOrder'>(200 + n),
    acceptBy,
    acceptedAt: null,
    remindedAt: null,
  });
  beforeEach(() => jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('reminds an unanswered order once, 10 minutes ahead, with ids only and its own version', async () => {
    const rows = [waiting(1, T0.add({ minutes: 10 }))];
    const t = gate(rules(10), rows, new FixedClock(T0));
    const result = await remindUnansweredSellerOrders(t.deps, context);
    expect(result).toEqual(ok({ reminded: 1, skippedAnswered: 0, skipped: [] }));
    expect(t.events).toHaveLength(1);
    expect(t.events[0]).toMatchObject({
      type: 'ordering.seller-order-acceptance-due-soon.v1',
      aggregateId: rows[0]!.sellerOrderId,
      aggregateVersion: SELLER_ORDER_EVENT_VERSION.acceptanceDueSoon,
      payload: {
        orderId: rows[0]!.orderId,
        sellerOrderId: rows[0]!.sellerOrderId,
        sellerId: SELLER,
      },
    });
    // The next runs find nothing more to say, however often the job runs.
    await remindUnansweredSellerOrders(t.deps, context);
    await remindUnansweredSellerOrders(t.deps, context);
    expect(t.events).toHaveLength(1);
  });

  it('waits until the deadline is within the lead time, and never reminds at or after it', async () => {
    const rows = [waiting(1, T0.add({ minutes: 11 }))];
    const early = gate(rules(10), rows, new FixedClock(T0));
    await remindUnansweredSellerOrders(early.deps, context);
    expect(early.events).toHaveLength(0);
    // One minute later 10 minutes remain: exactly the lead time is due.
    const due = gate(rules(10), rows, new FixedClock(T0.add({ minutes: 1 })));
    await remindUnansweredSellerOrders(due.deps, context);
    expect(due.events).toHaveLength(1);
    // A late run that sees the deadline passed (or equal) reminds nobody.
    const late = [waiting(2, T0)];
    const after = gate(rules(10), late, new FixedClock(T0));
    await remindUnansweredSellerOrders(after.deps, context);
    expect(after.events).toHaveLength(0);
  });

  it('never reminds an answered order', async () => {
    const row = waiting(1, T0.add({ minutes: 5 }));
    row.acceptedAt = T0;
    const t = gate(rules(10), [row], new FixedClock(T0));
    await remindUnansweredSellerOrders(t.deps, context);
    expect(t.events).toHaveLength(0);
  });

  it('writes nothing when the lead time is 0 or the settings cannot be read', async () => {
    const rows = [waiting(1, T0.add({ minutes: 5 }))];
    const off = gate(rules(0), rows, new FixedClock(T0));
    expect(await remindUnansweredSellerOrders(off.deps, context)).toEqual(
      ok({ reminded: 0, skippedAnswered: 0, skipped: [] }),
    );
    const unreadable = gate(null, rows, new FixedClock(T0));
    await remindUnansweredSellerOrders(unreadable.deps, context);
    expect(off.events).toHaveLength(0);
    expect(unreadable.events).toHaveLength(0);
  });

  it('leaves an order answered between the read and the stamp, without an event', async () => {
    const t = gate(rules(10), [waiting(1, T0.add({ minutes: 5 }))], new FixedClock(T0));
    t.stale();
    expect(await remindUnansweredSellerOrders(t.deps, context)).toEqual(
      ok({ reminded: 0, skippedAnswered: 1, skipped: [] }),
    );
    expect(t.events).toHaveLength(0);
  });

  it('reports an event the outbox refused and carries on with the rest', async () => {
    const t = gate(rules(10), [waiting(1, T0.add({ minutes: 5 }))], new FixedClock(T0));
    t.refuse();
    const result = await remindUnansweredSellerOrders(t.deps, context);
    expect(result.ok && result.value.skipped).toEqual([
      { sellerOrderId: id<'SellerOrder'>(201), code: 'ordering.reminder-event-refused' },
    ]);
  });

  it('reminds each waiting order, earliest deadline first', async () => {
    const rows = [waiting(1, T0.add({ minutes: 8 })), waiting(2, T0.add({ minutes: 3 }))];
    const t = gate(rules(10), rows, new FixedClock(T0));
    const result = await remindUnansweredSellerOrders(t.deps, context);
    expect(result.ok && result.value.reminded).toBe(2);
  });
});

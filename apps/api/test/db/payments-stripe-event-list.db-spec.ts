import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import {
  MAX_ATTEMPTS,
  type EventOutcome,
  type KeptEventType,
} from '../../src/modules/payments/application/ports/stripe-event-inbox';
import type {
  StripeEventFilter,
  StripeEventRerun,
  StripeEventReview,
} from '../../src/modules/payments/domain/stripe-event-list';
import { PrismaStripeEventInbox } from '../../src/modules/payments/infrastructure/prisma-stripe-event-inbox';
import { PrismaStripeEventListStore } from '../../src/modules/payments/infrastructure/prisma-stripe-event-list.store';
import { PrismaPaymentsWorkQueueCountReader } from '../../src/modules/payments/infrastructure/prisma-work-queue-count.reader';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The admin's list of Stripe events and Run again (accounting 1.5) on PostgreSQL, as the
// application role, for both Market fixtures. Other files write the same table at the same time
// (with later dates), so every row here is received in 1997 and every read is bounded to that year.

const NOW = Temporal.Instant.from('1997-06-10T00:00:00Z');
const YEAR = {
  from: Temporal.Instant.from('1997-01-01T00:00:00Z'),
  to: Temporal.Instant.from('1998-01-01T00:00:00Z'),
};
const WINDOW = {
  staleBefore: NOW.subtract({ hours: 1 }),
  failedSince: NOW.subtract({ hours: 168 }),
};
const NEWEST = { key: 'received', direction: 'desc' } as const;
const OLDEST = { key: 'received', direction: 'asc' } as const;
const ADMIN = randomUUID() as Id<'Account'>;
let sequence = 0;
const nextEventId = () => `evt_list_${process.pid}_${(sequence += 1)}_${Date.now()}`;

describe.each(TEST_MARKETS)('Stripe event list in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let inbox: PrismaStripeEventInbox;
  let list: PrismaStripeEventListStore;
  let counts: PrismaPaymentsWorkQueueCountReader;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    inbox = new PrismaStripeEventInbox(db.service);
    list = new PrismaStripeEventListStore(db.service);
    counts = new PrismaPaymentsWorkQueueCountReader(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const run = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  /** One event received at `at`; tried once and finished with `outcome`, or left waiting. */
  const event = async (
    at: Temporal.Instant,
    outcome: EventOutcome | null,
    type: KeptEventType = 'payment_intent.amount_capturable_updated',
    objectId = 'pi_list_0001',
  ) => {
    const eventId = nextEventId();
    await run(market, async () => {
      await inbox.record(market, { eventId, type, objectId, receivedAt: at });
      await inbox.claim(market, eventId, 0, at.add({ minutes: 1 }));
      if (outcome !== null) await inbox.finish(market, eventId, outcome, at, 1);
    });
    return eventId;
  };
  const rerunOf = (eventId: string, attemptsBefore: number): StripeEventRerun => ({
    id: randomUUID() as Id<'StripeEventRerun'>,
    eventId,
    attemptsBefore,
    requestedBy: ADMIN,
    requestedAt: NOW,
  });
  const filter = (part: Partial<StripeEventFilter>): StripeEventFilter => ({
    view: 'failed',
    kind: null,
    reference: null,
    ...YEAR,
    ...part,
  });
  const idsOf = async (part: Partial<StripeEventFilter>, sort: typeof NEWEST | typeof OLDEST) =>
    (await run(market, () => list.page(market, filter(part), WINDOW, sort, 0, 100))).map(
      ({ eventId }) => eventId,
    );
  const read = async (eventId: string) =>
    (await run(market, () => list.byIds(market, [eventId])))[0]!;

  it('lists each view, filter and page of its own Market', async () => {
    const stuck = await event(NOW.subtract({ hours: 48 }), null);
    const fresh = await event(NOW.subtract({ minutes: 5 }), null);
    const failed = await event(NOW.subtract({ hours: 24 }), 'failed');
    const oldFailed = await event(
      NOW.subtract({ hours: 400 }),
      'failed',
      'charge.dispute.created',
      'dp_list_0001',
    );
    const refused = await event(NOW.subtract({ hours: 3 }), 'rejected');
    await event(NOW.subtract({ hours: 2 }), 'confirmed');

    // A refused card payment needs a person until one has reviewed it; a refused dispute does not.
    await event(NOW.subtract({ hours: 4 }), 'rejected', 'charge.dispute.created', 'dp_list_0002');
    expect(await idsOf({ view: 'attention' }, NEWEST)).toEqual([refused, failed, stuck]);
    expect(await idsOf({ view: 'failed' }, OLDEST)).toEqual([oldFailed, failed]);
    expect(await idsOf({ view: 'waiting' }, NEWEST)).toEqual([fresh, stuck]);
    expect(await idsOf({ view: 'refused', kind: 'card-payment' }, NEWEST)).toEqual([refused]);
    expect(await idsOf({ view: 'rerun' }, NEWEST)).toEqual([]);
    expect(await idsOf({ kind: 'dispute' }, NEWEST)).toEqual([oldFailed]);
    expect(await idsOf({ kind: 'card-payment' }, NEWEST)).toEqual([failed]);
    expect(await idsOf({ reference: 'dp_list_0001' }, NEWEST)).toEqual([oldFailed]);
    expect(await idsOf({ reference: failed }, NEWEST)).toEqual([failed]);
    expect(await idsOf({ to: NOW.subtract({ hours: 24 }) }, NEWEST)).toEqual([oldFailed]);
    expect(await run(market, () => list.count(market, filter({}), WINDOW))).toBe(2);

    // The dashboard's queue counts the events of Needs attention: the same oldest one, and the
    // waiting and failed ones past the age limit.
    const queue = await run(market, () => counts.failedWebhooks(market, NOW, WINDOW.staleBefore));
    expect(queue.oldestAt).toEqual((await read(stuck)).receivedAt);
    expect(queue.overdue).toBe(3);

    // Previous/Next starts after the cursor.
    const cursor = { receivedAt: (await read(failed)).receivedAt, eventId: failed };
    const next = await run(market, () =>
      list.page(market, filter({}), WINDOW, NEWEST, 0, 100, cursor),
    );
    expect(next.map(({ eventId }) => eventId)).toEqual([oldFailed]);

    expect(await run(other, () => list.byIds(other, [failed]))).toEqual([]);
    const totals = await run(market, () => list.countByView(market, WINDOW));
    expect(totals.failed).toBeGreaterThanOrEqual(2);
    expect(totals.attention).toBeGreaterThanOrEqual(2);
  });

  it('keeps one review of an event for good, and takes it out of Needs attention', async () => {
    const eventId = await event(NOW.subtract({ hours: 700 }), 'rejected');
    const review = (note: string, target = market): StripeEventReview => ({
      id: randomUUID() as Id<'StripeEventReview'>,
      eventId,
      note,
      reviewedBy: ADMIN,
      reviewedAt: target === market ? NOW : NOW.add({ hours: 1 }),
    });
    const store = (one: StripeEventReview, target = market) =>
      run(target, () => list.addReview(target, one));
    expect(await idsOf({ view: 'attention', reference: eventId }, NEWEST)).toEqual([eventId]);
    expect((await read(eventId)).reviewedAt).toBeNull();

    // The event is not one of the other Market.
    await expect(store(review('elsewhere', other), other)).rejects.toThrow();
    await expect(store(review(' padded'))).rejects.toThrow();
    // Two admins at the same moment: one note stands.
    const [first, second] = [review('one'), review('two')];
    const both = await Promise.all([store(first), store(second)]);
    expect(both.sort()).toEqual([false, true]);
    const kept = await run(market, () => list.reviewOf(market, eventId));
    expect([first, second]).toContainEqual(kept);
    expect(await run(other, () => list.reviewOf(other, eventId))).toBeNull();
    expect(await idsOf({ view: 'attention', reference: eventId }, NEWEST)).toEqual([]);
    expect(await idsOf({ view: 'refused', reference: eventId }, NEWEST)).toEqual([eventId]);
    expect((await read(eventId)).reviewedAt).toEqual(NOW);

    for (const statement of [
      `UPDATE payments.stripe_event_reviews SET note = 'x' WHERE event_id = '${eventId}'`,
      `DELETE FROM payments.stripe_event_reviews WHERE event_id = '${eventId}'`,
      'TRUNCATE payments.stripe_event_reviews',
    ]) {
      await expect(sql.query(statement)).rejects.toMatchObject({
        code: expect.stringMatching(/^(42501|23001)$/) as string,
      });
    }
  });

  it('puts a failed event back once, past every earlier round, and keeps who did it', async () => {
    const eventId = await event(NOW.subtract({ hours: 30 }), 'failed');
    const put = (rerun: StripeEventRerun, target = market) =>
      run(target, () => list.putBack(target, rerun));

    // Another Market, or a number of tries that is no longer true: nothing changes.
    expect(await put(rerunOf(eventId, 1), other)).toBe(false);
    expect(await put(rerunOf(eventId, 5))).toBe(false);
    expect((await read(eventId)).outcome).toBe('failed');

    // Two admins at the same moment: one of them wins.
    const both = await Promise.all([put(rerunOf(eventId, 1)), put(rerunOf(eventId, 1))]);
    expect(both.sort()).toEqual([false, true]);
    const base = MAX_ATTEMPTS + 1;
    expect(await read(eventId)).toMatchObject({
      attempts: base,
      attemptsBase: base,
      nextAttemptAt: NOW,
      processedAt: null,
      outcome: null,
    });
    expect(await run(market, () => list.rerunsOf(market, eventId))).toMatchObject([
      { eventId, attemptsBefore: 1, requestedBy: ADMIN, requestedAt: NOW },
    ]);
    expect(await run(other, () => list.rerunsOf(other, eventId))).toEqual([]);
    expect(await idsOf({ view: 'rerun' }, NEWEST)).toEqual([eventId]);

    // A run of the earlier round can neither take a try nor write its outcome.
    expect(await run(market, () => inbox.claim(market, eventId, 1, NOW))).toBe(false);
    expect(await run(market, () => inbox.finish(market, eventId, 'failed', NOW, 1))).toBe(false);
    // The new round is due at once and finishes as usual.
    const due = await run(market, () => inbox.due(market, NOW, 500));
    expect(due.find((e) => e.eventId === eventId)).toMatchObject({
      attempts: base,
      attemptsBase: base,
    });
    expect(await run(market, () => inbox.claim(market, eventId, base, NOW))).toBe(true);
    expect(await run(market, () => inbox.finish(market, eventId, 'confirmed', NOW, base + 1))).toBe(
      true,
    );
    // Done: it is not run again.
    expect(await put(rerunOf(eventId, base + 1))).toBe(false);
  });

  it('never changes or removes a rerun, for any role', async () => {
    const eventId = await event(NOW.subtract({ hours: 31 }), 'failed');
    await run(market, () => list.putBack(market, rerunOf(eventId, 1)));
    for (const statement of [
      `UPDATE payments.stripe_event_reruns SET attempts_before = 2 WHERE event_id = '${eventId}'`,
      `DELETE FROM payments.stripe_event_reruns WHERE event_id = '${eventId}'`,
      'TRUNCATE payments.stripe_event_reruns',
    ]) {
      await expect(sql.query(statement)).rejects.toMatchObject({
        // The application role has no such right; the trigger stops the owner too.
        code: expect.stringMatching(/^(42501|23001)$/) as string,
      });
    }
    expect(await run(market, () => list.rerunsOf(market, eventId))).toHaveLength(1);
  });
});

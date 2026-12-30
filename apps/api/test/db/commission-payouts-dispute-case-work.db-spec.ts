import { randomUUID } from 'node:crypto';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { StoredDisputeNote } from '../../src/modules/commission-payouts/application/ports/dispute-case-work.repository';
import type { DisputeListFilter } from '../../src/modules/commission-payouts/domain/admin-dispute-list';
import type { DisputeCase } from '../../src/modules/commission-payouts/domain/dispute';
import { PrismaAdminDisputeListReader } from '../../src/modules/commission-payouts/infrastructure/prisma-admin-dispute-list.reader';
import { PrismaDisputeCaseWorkRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-dispute-case-work.repository';
import { PrismaDisputeRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-dispute.repository';
import { PrismaBuyerOrderMailRepository } from '../../src/modules/notifications/infrastructure/prisma-buyer-order-mail.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Accounting PR 3.1 on PostgreSQL, as the application role, in both Market fixtures: the owner of a
// dispute case under its version, the notes and answers that can never be changed or read in clear,
// the reminders, the counts of closed cases, the owner filter of the list, and the record of the
// mails to a buyer. Other files write into the same database, so reads are scoped to own ids.

const T0 = Temporal.Instant.from('2026-12-20T03:00:00Z');
const CURRENCY = { AU: 'AUD', ZZ: 'JPY' } as const;
const CHECK = '23514';
const FOREIGN_KEY = '23503';
const NO_PRIVILEGE = '42501';
const SEALED = `v1.${'A'.repeat(60)}`;
const uuid = <K extends string>() => randomUUID() as Id<K>;
const NO_FILTER: DisputeListFilter = {
  bucket: null,
  status: null,
  moneyState: null,
  caseOrOrderId: null,
  from: null,
  to: null,
  dueBefore: null,
  minAmount: null,
  maxAmount: null,
  orderIds: null,
  owner: null,
};

describe.each(TEST_MARKETS)('the work on a dispute case in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCY[code];
  let db: Persistence;
  let sql: Client;
  let work: PrismaDisputeCaseWorkRepository;
  let disputes: PrismaDisputeRepository;
  let mails: PrismaBuyerOrderMailRepository;

  beforeAll(async () => {
    db = createPersistence();
    work = new PrismaDisputeCaseWorkRepository(db.service);
    disputes = new PrismaDisputeRepository(db.service);
    mails = new PrismaBuyerOrderMailRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  const run = async <T>(target: MarketContext, body: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await body()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const caseOf = async (fields: Partial<DisputeCase> = {}): Promise<DisputeCase> => {
    const c: DisputeCase = {
      disputeId: uuid<'Dispute'>(),
      orderId: uuid<'Order'>(),
      providerDisputeId: 'dp_work',
      amount: money(2000n, currency),
      status: 'needs_response',
      inquiry: false,
      closed: false,
      outcome: null,
      reason: 'fraudulent',
      evidenceDueBy: null,
      sellerLeadDays: 3,
      fundsWithdrawn: false,
      fundsWithdrawnAt: null,
      fundsReinstated: false,
      fundsReinstatedAt: null,
      openedAt: T0,
      closedAt: null,
      bucket: 'needs-response',
      lastSyncedVersion: 1,
      createdAt: T0,
      updatedAt: T0,
      ...fields,
    };
    expect(await run(market, () => disputes.insert(market, c))).toBe(true);
    return c;
  };
  const noteOf = (
    disputeId: Id<'Dispute'>,
    sellerOrderId: Id<'SellerOrder'> | null,
    minutes: number,
  ): StoredDisputeNote => ({
    id: uuid<'DisputeNote'>(),
    disputeId,
    kind: sellerOrderId === null ? 'note' : 'seller-answer',
    sellerOrderId,
    authorAccountId: uuid<'Account'>(),
    bodySealed: SEALED,
    createdAt: T0.add({ minutes }),
  });

  it('keeps the owner under its version, and the list finds own and unowned cases', async () => {
    const [mine, freed, never] = [await caseOf(), await caseOf(), await caseOf()];
    const me = uuid<'Account'>();
    const change = { by: me, at: T0 };
    expect(await run(market, () => work.ownerOf(market, mine.disputeId))).toEqual({
      accountId: null,
      version: 0,
    });
    await run(market, async () => {
      await work.saveOwner(market, mine.disputeId, { accountId: me, version: 1 }, change);
      await work.saveOwner(market, freed.disputeId, { accountId: me, version: 1 }, change);
      await work.saveOwner(market, freed.disputeId, { accountId: null, version: 2 }, change);
    });
    expect(await run(market, () => work.ownerOf(market, freed.disputeId))).toEqual({
      accountId: null,
      version: 2,
    });
    // A version that was not the stored one plus one changes nothing.
    await expect(
      run(market, () =>
        work.saveOwner(market, freed.disputeId, { accountId: me, version: 9 }, change),
      ),
    ).rejects.toThrow('not saved');
    const all = [mine, freed, never];
    const ids = all.map((c) => c.disputeId);
    expect(await run(market, () => work.ownersOf(market, ids))).toEqual(
      new Map([[mine.disputeId, me]]),
    );
    expect(await run(other, () => work.ownersOf(other, ids))).toEqual(new Map());

    const list = new PrismaAdminDisputeListReader(db.service);
    const found = async (owner: DisputeListFilter['owner']) => {
      const filter = { ...NO_FILTER, owner, orderIds: all.map((c) => c.orderId) };
      const rows = await run(market, () =>
        list.page(market, filter, { key: 'opened', direction: 'desc' }, 0, 10),
      );
      expect(await run(market, () => list.count(market, filter))).toBe(rows.length);
      return new Set(rows.map((c) => c.disputeId));
    };
    expect(await found(me)).toEqual(new Set([mine.disputeId]));
    expect(await found('none')).toEqual(new Set([freed.disputeId, never.disputeId]));
    expect((await found(null)).size).toBe(3);
  });

  it('answers the notes newest first and the latest answer of each seller order', async () => {
    const { disputeId } = await caseOf();
    const [a, b] = [uuid<'SellerOrder'>(), uuid<'SellerOrder'>()];
    const stored = [
      noteOf(disputeId, null, 1),
      noteOf(disputeId, null, 2),
      noteOf(disputeId, a, 3),
      noteOf(disputeId, a, 4),
      noteOf(disputeId, b, 5),
    ];
    await run(market, async () => {
      for (const note of stored) await work.insertNote(market, note);
    });
    const notes = await run(market, () => work.notesOf(market, disputeId, 10));
    expect(notes).toEqual([stored[1], stored[0]]);
    expect(await run(market, () => work.notesOf(market, disputeId, 1))).toHaveLength(1);
    const answers = await run(market, () => work.latestAnswers(market, disputeId));
    expect(new Set(answers.map((note) => note.id))).toEqual(
      new Set([stored[3]!.id, stored[4]!.id]),
    );
    expect(await run(other, () => work.notesOf(other, disputeId, 10))).toEqual([]);
    expect(await run(other, () => work.latestAnswers(other, disputeId))).toEqual([]);
    const [answered] = answers;
    expect(
      await run(market, () => work.hasAnswer(market, disputeId, answered!.sellerOrderId!)),
    ).toBe(true);
    expect(await run(market, () => work.hasAnswer(market, disputeId, uuid<'SellerOrder'>()))).toBe(
      false,
    );
  });

  it('refuses a text in clear, a wrong shape, another case, and any change of what was written', async () => {
    const { disputeId } = await caseOf();
    const insert = (fields: Record<string, unknown> = {}) => {
      const row: Record<string, unknown> = {
        id: randomUUID(),
        market_id: market.marketId,
        tenant_id: market.tenantId,
        dispute_id: disputeId,
        kind: 'note',
        seller_order_id: null,
        author_account_id: randomUUID(),
        body_ciphertext: SEALED,
        created_at: new Date(),
        ...fields,
      };
      const columns = Object.keys(row);
      return codeOf(
        sql.query(
          `INSERT INTO commission_payouts.dispute_notes (${columns.join(', ')})
           VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        ),
      );
    };
    expect(await insert()).toBe('allowed');
    expect(await insert({ body_ciphertext: 'The store sent the goods to 1 Test St.' })).toBe(CHECK);
    expect(await insert({ seller_order_id: randomUUID() })).toBe(CHECK);
    expect(await insert({ kind: 'seller-answer' })).toBe(CHECK);
    expect(await insert({ kind: 'other' })).toBe(CHECK);
    expect(await insert({ dispute_id: randomUUID() })).toBe(FOREIGN_KEY);
    // A case of this Market cannot carry a note of another one.
    expect(await insert({ market_id: other.marketId })).toBe(FOREIGN_KEY);
    for (const table of ['dispute_notes', 'dispute_reminders']) {
      expect(await codeOf(sql.query(`DELETE FROM commission_payouts.${table}`))).toBe(NO_PRIVILEGE);
      expect(
        await codeOf(sql.query(`UPDATE commission_payouts.${table} SET tenant_id = 'x'`)),
      ).toBe(NO_PRIVILEGE);
    }
    expect(
      await codeOf(sql.query(`UPDATE commission_payouts.dispute_owners SET dispute_id = NULL`)),
    ).toBe(NO_PRIVILEGE);
  });

  it('answers when each seller order was last reminded', async () => {
    const { disputeId } = await caseOf();
    const [a, b] = [uuid<'SellerOrder'>(), uuid<'SellerOrder'>()];
    await run(market, async () => {
      for (const [sellerOrderId, hours] of [
        [a, 0],
        [a, 24],
        [b, 1],
      ] as const) {
        await work.insertReminder(market, {
          id: uuid<'DisputeReminder'>(),
          disputeId,
          sellerOrderId,
          remindedBy: uuid<'Account'>(),
          remindedAt: T0.add({ hours }),
        });
      }
    });
    expect(await run(market, () => work.lastReminders(market, disputeId))).toEqual(
      new Map([
        [a, T0.add({ hours: 24 })],
        [b, T0.add({ hours: 1 })],
      ]),
    );
    expect(await run(other, () => work.lastReminders(other, disputeId))).toEqual(new Map());
  });

  it('counts closed cases by outcome from an instant on', async () => {
    // Far in the future: no case of another file closes there.
    const from = Temporal.Instant.from('2091-01-01T00:00:00Z');
    const closed = (fields: Partial<DisputeCase>, minutes: number) => {
      const at = from.add({ minutes });
      return caseOf({ closed: true, closedAt: at, updatedAt: at, bucket: 'closed', ...fields });
    };
    await closed({ outcome: 'won', status: 'won', bucket: 'won' }, 0);
    await closed({ outcome: 'lost', status: 'lost' }, 1);
    await closed({ outcome: 'lost', status: 'lost' }, 2);
    // Before the period, by a minute.
    await closed({ outcome: 'lost', status: 'lost' }, -1);
    const groups = await run(market, () => work.closedSince(market, from));
    expect(new Set(groups.map((g) => `${g.outcome}:${g.count}:${g.amount.amount}`))).toEqual(
      new Set(['won:1:2000', 'lost:2:4000']),
    );
    expect(groups.every((g) => g.amount.currency === currency && !g.inquiry)).toBe(true);
    const all = await run(market, () => work.closedSince(market, null));
    const lost = (rows: typeof all) =>
      rows.filter((g) => g.outcome === 'lost').reduce((sum, g) => sum + g.count, 0);
    expect(lost(all)).toBeGreaterThanOrEqual(3);
  });

  it('records which mails went to a buyer, once per event, for one order of one Market', async () => {
    const orderId = uuid<'Order'>();
    const mail = (kind: 'confirmation' | 'shipped', hours: number) => ({
      eventId: randomUUID(),
      orderId,
      sellerOrderId: kind === 'shipped' ? randomUUID() : null,
      kind,
      sentAt: T0.add({ hours }),
    });
    const [shipped, confirmation] = [mail('shipped', 5), mail('confirmation', 1)];
    await run(market, async () => {
      await mails.insert(market, shipped);
      await mails.insert(market, confirmation);
    });
    expect(await run(market, () => mails.ofOrder(market, orderId, 10))).toEqual([
      confirmation,
      shipped,
    ]);
    expect(await run(other, () => mails.ofOrder(other, orderId, 10))).toEqual([]);
    await expect(run(market, () => mails.insert(market, confirmation))).rejects.toThrow();
    expect(
      await codeOf(sql.query(`UPDATE notifications.buyer_order_mails SET sent_at = now()`)),
    ).toBe(NO_PRIVILEGE);
    // The owner role holds the privilege; the trigger stops it too.
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      await expect(
        owner.query(`UPDATE notifications.buyer_order_mails SET sent_at = now()`),
      ).rejects.toThrow(/insert-only|append-only|not allowed|cannot/i);
    } finally {
      await owner.end();
    }
  });
});

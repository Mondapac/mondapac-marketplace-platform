import { randomBytes } from 'node:crypto';
import { money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import {
  buildChangeSet,
  changeSetIdOf,
  targetKey,
  type ChangeSet,
  type ChangeSetTarget,
} from '../../src/modules/assistant/domain/change-set';
import { PrismaChangeSetRepository } from '../../src/modules/assistant/infrastructure/prisma-change-set.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The ChangeSet engine's store as the application role, in both Market fixtures (seller assistant
// phase 1, PR 4): a set and its rows read back field by field by their own user only, never from
// the other Market; a row is used once, also by two concurrent saves; discard and expiry close it;
// the purge deletes expired sets with their rows; a conversation's delete takes its sets; the
// CHECKs refuse what the engine refuses and the grants keep rows from being changed or deleted.

const T0 = Temporal.Instant.from('2026-12-08T09:00:00Z');
const CHECK = '23514';
const DENIED = '42501';
let next = 0x7c0000;
const freshId = <T extends string>(): Id<T> => {
  next += 1;
  const parsed = parseId(`01990000-0000-7000-8000-${next.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe.each(TEST_MARKETS)('seller assistant change sets in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let repo: PrismaChangeSetRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    repo = new PrismaChangeSetRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  const inUnit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };

  /** A seller user's conversation in `target`, and a set of two rows in it. */
  const seed = async (target: MarketContext = market, at: Temporal.Instant = T0) => {
    const sellerId = freshId<'Seller'>();
    const accountId = freshId<'Account'>();
    const conversationId = freshId<'Conversation'>();
    await sql.query(
      `INSERT INTO assistant.conversations
         (id, market_id, tenant_id, account_id, seller_id, turns, retention_days, started_at,
          last_message_at)
       VALUES ($1, $2, $3, $4, $5, 1, 0, $6, $6)`,
      [conversationId, target.marketId, target.tenantId, accountId, sellerId, at.toString()],
    );
    const price: ChangeSetTarget = {
      kind: 'offer-price',
      offerId: freshId(),
      variantId: freshId(),
    };
    const draft: ChangeSetTarget = {
      kind: 'draft-stock',
      productId: freshId(),
      variantId: freshId(),
    };
    const built = buildChangeSet({
      id: changeSetIdOf(randomBytes(16)),
      owner: { sellerId, accountId, conversationId },
      kind: 'price-list',
      now: at,
      promptVersion: 'seller-assistant-2',
      currency: 'AUD',
      maxRows: 2000,
      instruction: null,
      rows: [
        {
          target: price,
          before: money(1850n, 'AUD'),
          value: money(1990n, 'AUD'),
          baseVersion: 4,
          sourceLine: 2,
        },
        { target: draft, before: null, value: 12, baseVersion: null, sourceLine: 3 },
      ],
      rights: new Set(['price', 'stock', 'draft']),
    });
    if (!built.ok) throw new Error('not built');
    const changeSet: ChangeSet = built.value.changeSet;
    await inUnit(target, () => repo.insert(target, changeSet));
    return { changeSet, holder: { sellerId, accountId }, conversationId, price, draft };
  };

  it('reads a set back field by field for its own user only, in its own Market only', async () => {
    const { changeSet, holder } = await seed();
    expect(await inUnit(market, () => repo.find(market, holder, changeSet.id))).toEqual({
      ...changeSet,
      discarded: false,
      usedRows: [],
    });
    const teammate = { ...holder, accountId: freshId<'Account'>() };
    expect(await inUnit(market, () => repo.find(market, teammate, changeSet.id))).toBeNull();
    expect(await inUnit(other, () => repo.find(other, holder, changeSet.id))).toBeNull();
    expect(await inUnit(market, () => repo.liveCount(market, holder.sellerId, T0))).toBe(1);
    expect(await inUnit(other, () => repo.liveCount(other, holder.sellerId, T0))).toBe(0);
    expect(
      await inUnit(market, () => repo.liveCount(market, holder.sellerId, T0.add({ minutes: 30 }))),
    ).toBe(0);
  });

  it('uses a row once, even for two saves at the same time', async () => {
    const { changeSet, holder, price } = await seed();
    const use = () =>
      inUnit(market, () => repo.useRow(market, holder, changeSet.id, targetKey(price), T0));
    const [first, second] = await Promise.all([use(), use()]);
    expect([first, second].filter((row) => row !== null)).toEqual([changeSet.rows[0]]);
    expect(await use()).toBeNull();
    expect((await inUnit(market, () => repo.find(market, holder, changeSet.id)))?.usedRows).toEqual(
      [1],
    );
  });

  it("does not use a row of a discarded, expired or other user's set", async () => {
    const { changeSet, holder, price } = await seed();
    const key = targetKey(price);
    const teammate = { ...holder, accountId: freshId<'Account'>() };
    expect(
      await inUnit(market, () => repo.useRow(market, teammate, changeSet.id, key, T0)),
    ).toBeNull();
    expect(
      await inUnit(market, () =>
        repo.useRow(market, holder, changeSet.id, key, T0.add({ minutes: 30 })),
      ),
    ).toBeNull();
    expect(await inUnit(market, () => repo.discard(market, holder, changeSet.id, T0))).toBe(true);
    expect(await inUnit(market, () => repo.discard(market, holder, changeSet.id, T0))).toBe(false);
    expect(
      await inUnit(market, () => repo.useRow(market, holder, changeSet.id, key, T0)),
    ).toBeNull();
    expect((await inUnit(market, () => repo.find(market, holder, changeSet.id)))?.discarded).toBe(
      true,
    );
  });

  it('purges expired sets with their rows, in its own Market only, and follows its conversation', async () => {
    const old = await seed(market, T0.subtract({ hours: 3 }));
    const fresh = await seed(market, T0);
    const elsewhere = await seed(other, T0.subtract({ hours: 3 }));
    expect(
      await inUnit(market, () => repo.purgeExpired(market, T0, 10_000)),
    ).toBeGreaterThanOrEqual(1);
    expect(await inUnit(market, () => repo.find(market, old.holder, old.changeSet.id))).toBeNull();
    const { rows } = await sql.query(
      `SELECT 1 FROM assistant.change_set_rows WHERE market_id = $1 AND change_set_id = $2`,
      [code, old.changeSet.id],
    );
    expect(rows).toHaveLength(0);
    expect(
      await inUnit(market, () => repo.find(market, fresh.holder, fresh.changeSet.id)),
    ).not.toBeNull();
    expect(
      await inUnit(other, () => repo.find(other, elsewhere.holder, elsewhere.changeSet.id)),
    ).not.toBeNull();
    // Deleting the conversation (its purge) takes its sets.
    await sql.query(`DELETE FROM assistant.conversations WHERE market_id = $1 AND id = $2`, [
      code,
      fresh.conversationId,
    ]);
    expect(
      await inUnit(market, () => repo.find(market, fresh.holder, fresh.changeSet.id)),
    ).toBeNull();
  });

  it('lets the application role change only discarded_at and used_at, and delete only sets', async () => {
    const { changeSet } = await seed();
    await expect(
      sql.query(`UPDATE assistant.change_set_rows SET after_value = 1 WHERE change_set_id = $1`, [
        changeSet.id,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`UPDATE assistant.change_sets SET expires_at = now() WHERE id = $1`, [
        changeSet.id,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM assistant.change_set_rows WHERE change_set_id = $1`, [changeSet.id]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('refuses what the engine refuses: lifetime, target shape, currency, values', async () => {
    const { changeSet } = await seed();
    await expect(
      sql.query(
        `INSERT INTO assistant.change_sets (id, market_id, tenant_id, seller_id, account_id,
           conversation_id, kind, prompt_version, row_count, created_at, expires_at)
         SELECT $1, market_id, tenant_id, seller_id, account_id, conversation_id, kind,
           prompt_version, row_count, created_at, created_at + INTERVAL '2 hours'
         FROM assistant.change_sets WHERE market_id = $2 AND id = $3`,
        [changeSetIdOf(randomBytes(16)), code, changeSet.id],
      ),
    ).rejects.toMatchObject({ code: CHECK });
    const row = (columns: Record<string, unknown>) => {
      const values = {
        market_id: code,
        tenant_id: market.tenantId,
        change_set_id: changeSet.id,
        row_no: 100 + Math.floor(Math.random() * 1000),
        target_kind: 'offer-price',
        target_key: `k-${Math.random()}`,
        offer_id: freshId(),
        variant_id: freshId(),
        after_value: 100,
        currency: 'AUD',
        ...columns,
      };
      const names = Object.keys(values);
      return sql.query(
        `INSERT INTO assistant.change_set_rows (${names.join(', ')})
         VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(values),
      );
    };
    await expect(row({})).resolves.toBeDefined();
    await expect(row({ currency: null })).rejects.toMatchObject({ code: CHECK });
    await expect(row({ after_value: 0 })).rejects.toMatchObject({ code: CHECK });
    await expect(row({ target_kind: 'offer-stock' })).rejects.toMatchObject({ code: CHECK });
    await expect(
      row({ target_kind: 'draft-price', offer_id: null, product_id: freshId(), before_value: 5 }),
    ).rejects.toMatchObject({ code: CHECK });
    await expect(
      row({
        target_kind: 'offer-stock',
        source_id: freshId(),
        currency: null,
        after_value: 2_000_000,
      }),
    ).rejects.toMatchObject({ code: CHECK });
  });
});

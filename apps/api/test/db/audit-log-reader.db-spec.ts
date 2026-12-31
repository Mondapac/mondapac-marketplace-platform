import { Logger } from '@nestjs/common';
import { auditField, defineAuditAction, err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import {
  AuditLogRefusedError,
  EMPTY_AUDIT_LOG_FILTER,
  type AuditLogFilter,
  type AuditLogReader,
  type AuditLogWindow,
} from '../../src/platform/audit/audit-log-reader';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { MODEL_MAP } from '../../src/generated/model-map';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import { createRawReadPort } from '../../src/platform/persistence/raw-reads/create-raw-read-port';
import { parseSql } from '../../src/platform/persistence/raw-reads/pg-parser';
import { RAW_READ_STATEMENTS } from '../../src/platform/persistence/raw-reads/statements';
import { auditTx } from '../../src/platform/persistence/audit/audit-transaction';
import { createAuditLogReader } from '../../src/platform/persistence/audit/prisma-audit-log-reader';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { asWorkerLogin, testDatabaseUrl } from './test-database';

// `AuditLogReader` on PostgreSQL as the application role, for both Market fixtures: every way it
// finds rows (Prisma, a list of actions, the rows about one id) gives the same answer as a plain
// filter of the rows in memory, in both directions, page by page and by cursor, and never a row of
// the other Market.

const actors = ['authenticated'] as const;
const Approved = defineAuditAction({
  action: 'sellers.seller.approved',
  targetType: 'sellers.seller',
  actors,
});
const PriceSet = defineAuditAction({
  action: 'sellers.price.set',
  targetType: 'sellers.price',
  actors,
  before: { sellerId: auditField.optional(auditField.id()), count: auditField.integer() },
  after: { sellerId: auditField.optional(auditField.id()), count: auditField.integer() },
});
const PromotionMade = defineAuditAction({
  action: 'sellers.promotion.created',
  targetType: 'sellers.promotion',
  actors,
  before: {
    ownerSellerId: auditField.optional(auditField.id()),
    referringSellerId: auditField.optional(auditField.id()),
  },
  after: { ownerSellerId: auditField.optional(auditField.id()) },
});

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterAll(() => jest.restoreAllMocks());

describe.each(TEST_MARKETS)('the audit log reader in market %s', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  // A year of its own per Market fixture: the specs of this file share one database.
  const clock = new FixedClock(
    Temporal.Instant.from(code === 'AU' ? '2031-01-01T00:00:00Z' : '2032-01-01T00:00:00Z'),
  );
  const START = clock.now();
  const ids = new UuidV7IdGenerator(clock);
  const catalogue = new AuditActionCatalogue();
  catalogue.register('sellers', [Approved, PriceSet, PromotionMade]);
  catalogue.seal();
  const audit = PersistenceModule.auditWriterFor('sellers').useFactory(
    catalogue,
    ids,
    clock,
    NO_PERMISSION_KEYS,
  ) as AuditWriter;
  const [ALI, SARA] = [ids.next<'Account'>(), ids.next<'Account'>()];
  const [SHOP, OTHER_SHOP] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
  let db: Persistence;
  let reader: AuditLogReader;
  /** The same reader when no range is small: a list of actions is read by time. */
  let byTime: AuditLogReader;
  /** Every row of the year, newest first. */
  let all: Awaited<ReturnType<AuditLogReader['page']>>;

  const write = async (
    entry: Parameters<AuditWriter['record']>[1],
    accountId: Id<'Account'> = ALI,
    m = market,
    correlationId = 'request-0001',
  ) => {
    await db.unitOfWork.run(m, async () => {
      const actor = testAuthenticatedActor(m, {
        population: 'admin',
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      });
      await audit.record(testCallContext(m, actor, correlationId), entry);
      return ok(undefined);
    });
  };
  const tick = () => clock.advance(Temporal.Duration.from({ seconds: 1 }));
  const inUnit = async <T>(work: () => Promise<T>, m = market): Promise<T> => {
    const read = await db.unitOfWork.run<T, never>(m, async () => ok(await work()), {
      readOnly: true,
    });
    if (!read.ok) throw new Error('unreachable');
    return read.value;
  };
  const filterOf = (extra: Partial<AuditLogFilter>): AuditLogFilter => ({
    ...EMPTY_AUDIT_LOG_FILTER,
    from: START,
    ...extra,
  });
  const page = (extra: Partial<AuditLogFilter> = {}, window: Partial<AuditLogWindow> = {}) =>
    inUnit(() =>
      reader.page(market, filterOf(extra), {
        direction: 'desc',
        after: null,
        offset: 0,
        limit: 100,
        ...window,
      }),
    );
  const price = (before: Id<'Seller'> | null, after: Id<'Seller'> | null) =>
    PriceSet.entry(ids.next<'Price'>(), {
      before: { sellerId: before, count: 1 },
      after: { sellerId: after, count: 1 },
    });

  beforeAll(async () => {
    db = createPersistence();
    const raw = await createRawReadPort(db.root, {
      parse: parseSql,
      list: RAW_READ_STATEMENTS,
      map: MODEL_MAP,
    });
    reader = createAuditLogReader(catalogue, raw.forModule('platform'));
    byTime = createAuditLogReader(catalogue, raw.forModule('platform'), {
      reached: 0,
      existing: 0,
    });
    await write(Approved.entry(SHOP, {}));
    await write(Approved.entry(OTHER_SHOP, {}), SARA);
    tick();
    // Three rows of one millisecond: only the id orders them.
    await write(price(null, SHOP));
    await write(price(SHOP, OTHER_SHOP));
    await write(price(OTHER_SHOP, null), SARA, market, 'request-0002');
    tick();
    await write(
      PromotionMade.entry(ids.next<'Promotion'>(), {
        before: { ownerSellerId: null, referringSellerId: OTHER_SHOP },
        after: { ownerSellerId: SHOP },
      }),
      SARA,
      market,
      SARA,
    );
    await write(Approved.entry(SHOP, {}), ALI, other);
    all = await page();
  });
  afterAll(async () => {
    await db.close();
  });

  it('gives the rows of the Market newest first, with names of fields and no values', () => {
    expect(all).toHaveLength(6);
    expect(all[0]).toMatchObject({
      action: 'sellers.promotion.created',
      actorId: SARA,
      fields: ['ownerSellerId', 'referringSellerId'],
    });
    expect(JSON.stringify(all)).not.toContain('"count":1');
    const keys = all.map((row) => [row.occurredAt.epochMilliseconds, row.id] as const);
    expect(keys).toEqual(
      [...keys].sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)),
    );
  });

  const names = (row: { action: string }) => row.action.split('.')[1];
  it.each<[string, () => Partial<AuditLogFilter>, number]>([
    ['actions', () => ({ actions: [PriceSet.action, PromotionMade.action] }), 4],
    ['no action at all', () => ({ actions: [] }), 0],
    ['an unknown action', () => ({ actions: ['sellers.nothing.here'] }), 0],
    ['actions of a target type', () => ({ actions: [PriceSet.action], targetType: 'x.y' }), 0],
    ['an account', () => ({ actorId: SARA }), 3],
    ['an account and actions', () => ({ actorId: SARA, actions: [PriceSet.action] }), 1],
    ['the system', () => ({ actorTypes: ['SYSTEM'] }), 0],
    ['a target', () => ({ targetType: 'sellers.seller', targetId: SHOP }), 1],
    ['a target without its type', () => ({ targetId: SHOP }), 1],
    ['a seller over all time', () => ({ from: null, sellerId: SHOP }), 4],
    [
      'an action over all time and its request',
      () => ({ from: null, correlationId: 'request-0002' }),
      1,
    ],
    ['a request', () => ({ correlationId: 'request-0002' }), 1],
    ['a seller', () => ({ sellerId: SHOP }), 4],
    // One of them names the shop only as the one that referred.
    ['the other seller', () => ({ sellerId: OTHER_SHOP }), 4],
    ['a seller and actions', () => ({ sellerId: SHOP, actions: [PriceSet.action] }), 2],
    ['a seller and an account', () => ({ sellerId: SHOP, actorId: SARA }), 1],
    // SARA's three rows; one of them is also the request that carries her id: counted once.
    ['a pasted account', () => ({ aboutId: SARA }), 3],
    ['a pasted account within a seller', () => ({ aboutId: SARA, sellerId: SHOP }), 1],
    ['a pasted seller', () => ({ aboutId: SHOP }), 4],
    ['a time range', () => ({ from: START.add({ seconds: 1 }), to: START.add({ seconds: 2 }) }), 3],
  ])('finds, counts, turns round and pages the rows of %s', async (_name, extra, expected) => {
    const filter = extra();
    const found = await page(filter);
    expect(found.map(names)).toHaveLength(expected);
    expect(await inUnit(() => reader.count(market, filterOf(filter)))).toBe(expected);
    expect(await inUnit(() => reader.ids(market, filterOf(filter), 'desc', 100))).toEqual(
      found.map((row) => row.id),
    );
    const order = all.map((row) => row.id);
    const placed = found.map((row) => order.indexOf(row.id));
    expect(placed).toEqual([...placed].sort((a, b) => a - b));

    for (const direction of ['desc', 'asc'] as const) {
      const wanted = direction === 'desc' ? found : [...found].reverse();
      const byPage: string[] = [];
      const byCursor: string[] = [];
      let after: AuditLogWindow['after'] = null;
      for (let n = 0; n < expected; n += 1) {
        const [row] = await page(filter, { direction, offset: n, limit: 1 });
        const [next] = await page(filter, { direction, after, limit: 1 });
        byPage.push(row!.id);
        byCursor.push(next!.id);
        after = next!;
      }
      expect(byPage).toEqual(wanted.map((row) => row.id));
      expect(byCursor).toEqual(byPage);
      expect(await page(filter, { direction, after, limit: 1 })).toHaveLength(
        after === null ? Math.min(expected, 1) : 0,
      );
    }
  });

  it('gives one record with its sides, waiting for its seal, and none of another Market', async () => {
    const row = all.find((one) => one.action === PriceSet.action)!;
    const entry = await inUnit(() => reader.entry(market, row.id));
    expect(entry).toMatchObject({ id: row.id, seal: null, after: { count: 1 } });
    expect(await inUnit(() => reader.entry(other, row.id), other)).toBeNull();
    expect(await inUnit(() => reader.byIds(other, [row.id]), other)).toEqual([]);
    expect(await inUnit(() => reader.records(other, [row.id]), other)).toEqual([]);
  });

  it('gives the records of a file with their sides, in the order asked', async () => {
    const wanted = [all[2]!, all[0]!, all[1]!].map((one) => one.id);
    const records = await inUnit(() => reader.records(market, wanted));
    expect(records.map((one) => one.id)).toEqual(wanted);
    for (const record of records) {
      const entry = (await inUnit(() => reader.entry(market, record.id)))!;
      expect({ ...record, seal: entry.seal }).toEqual(entry);
    }
    const many = Array.from({ length: 501 }, () => wanted[0]!);
    await expect(inUnit(() => reader.records(market, many))).rejects.toThrow();
  });

  it('reads a long list of actions by time with the same answer', async () => {
    for (const filter of [
      { actions: [PriceSet.action, PromotionMade.action] },
      { actions: [PriceSet.action], actorTypes: ['USER'] as const, targetType: 'sellers.price' },
      { actions: [PriceSet.action], actorTypes: ['ANONYMOUS'] as const },
    ]) {
      for (const direction of ['desc', 'asc'] as const) {
        const wanted = await inUnit(() => reader.ids(market, filterOf(filter), direction, 100));
        expect(await inUnit(() => byTime.ids(market, filterOf(filter), direction, 100))).toEqual(
          wanted,
        );
      }
    }
  });

  it('gives the place in the chain once a record is sealed', async () => {
    const row = all[0]!;
    const at = new Date(row.occurredAt.epochMilliseconds);
    // Only the worker may write a seal. Rolled back: the sealer's own specs read the chain of the
    // same Market.
    const worker = createPersistence({ databaseUrl: asWorkerLogin(testDatabaseUrl()) });
    const read = await worker.unitOfWork.run(market, async () => {
      await auditTx(market).auditLogSeal.create({
        data: {
          marketId: market.marketId,
          tenantId: market.tenantId,
          epoch: 1,
          chainSeq: 1_000_007n,
          auditLogId: row.id,
          auditOccurredAt: at,
          rowHash: new Uint8Array(32),
          chainHash: new Uint8Array(32),
          late: false,
          hashVersion: 1,
          sealedAt: at,
        },
      });
      return err(await reader.entry(market, row.id));
    });
    await worker.close();
    expect(!read.ok && read.error?.seal).toEqual({
      epoch: 1,
      chainSeq: 1_000_007,
      sealedAt: row.occurredAt,
    });
  });

  it('knows what an account did to a target since a moment', async () => {
    const did = (actorId: string, since = START) =>
      inUnit(() =>
        reader.hasOwnAct(market, { actorId, action: Approved.action, targetId: SHOP, since }),
      );
    expect(await did(ALI)).toBe(true);
    expect(await did(SARA)).toBe(false);
    expect(await did(ALI, START.add({ seconds: 1 }))).toBe(false);
  });

  it('refuses a filter or a window it cannot run', async () => {
    await expect(page({ sellerId: 'x' })).rejects.toBeInstanceOf(AuditLogRefusedError);
    await expect(page({}, { limit: 501 })).rejects.toBeInstanceOf(AuditLogRefusedError);
    await expect(page({}, { offset: -1 })).rejects.toBeInstanceOf(AuditLogRefusedError);
    expect(() => PersistenceModule.auditLogReaderFor('sellers')).toThrow('may not read');
  });
});

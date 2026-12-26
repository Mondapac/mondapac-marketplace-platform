import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  parseGroupRule,
  type CustomerGroupRule,
} from '../../src/modules/customers/domain/customer-group-rule';
import type { CustomerGroup } from '../../src/modules/customers/domain/customer-groups';
import type { CustomerSelector } from '../../src/modules/customers/domain/customer-list';
import type { CustomerOrderMark } from '../../src/modules/customers/domain/customer-read-models';
import { PrismaCustomerGroupRepository } from '../../src/modules/customers/infrastructure/prisma-customer-groups.repository';
import { PrismaCustomerListReader } from '../../src/modules/customers/infrastructure/prisma-customer-list.reader';
import { PrismaCustomerReadModelRepository } from '../../src/modules/customers/infrastructure/prisma-customer-read-models.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { customerRuleGroupsTestDatabaseUrl } from './test-database';

// Groups with conditions (marketing plan PR 5.2) as the application role, in both Market fixtures:
// each condition at its edges, the same answer from the count, the membership read and the
// Customers list, the order facts a sync keeps, the CHECKs, the grants and the erasure.

const T0 = Temporal.Instant.from('2026-12-20T12:00:00Z');
const ids = new UuidV7IdGenerator(new FixedClock(T0));
const daysAgo = (days: number, seconds = 0) => T0.subtract({ hours: days * 24, seconds });
const KEEP_SINCE = daysAgo(365);
const BLANK: CustomerSelector = {
  view: 'all',
  text: null,
  status: null,
  verified: null,
  joinedFrom: null,
  joinedTo: null,
  lastOrderFrom: null,
  lastOrderTo: null,
  ordersMin: null,
  ordersMax: null,
  spentMin: null,
  spentMax: null,
  group: null,
};
const ruleOf = (value: unknown): CustomerGroupRule => {
  const parsed = parseGroupRule(value);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
  return parsed.value;
};

describe.each(TEST_MARKETS)('rule-based customer groups in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const tag = `rule${Math.random().toString(36).slice(2, 8)}`;
  const admin = ids.next<'Account'>();
  let db: Persistence;
  let models: PrismaCustomerReadModelRepository;
  let reader: PrismaCustomerListReader;
  let groups: PrismaCustomerGroupRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: customerRuleGroupsTestDatabaseUrl() });
    models = new PrismaCustomerReadModelRepository(db.service);
    reader = new PrismaCustomerListReader(db.service);
    groups = new PrismaCustomerGroupRepository(db.service);
    sql = new Client({ connectionString: customerRuleGroupsTestDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const inUnit = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  interface Shopper {
    /** When each order was paid, newest first. */
    readonly orders?: readonly Temporal.Instant[];
    readonly marks?: readonly CustomerOrderMark[];
    readonly status?: 'active' | 'disabled';
    readonly stats?: false;
  }
  const customer = async (
    { orders = [], marks = [], status = 'active', stats }: Shopper = {},
    target = market,
  ): Promise<Id<'Account'>> => {
    const accountId = ids.next<'Account'>();
    await inUnit(async () => {
      await models.upsertDirectory(
        target,
        {
          accountId,
          email: `${tag}.${accountId.slice(-6)}@example.test`,
          displayName: null,
          status,
          emailVerified: true,
          signedUpAt: daysAgo(200),
        },
        T0,
      );
      if (stats === false) return;
      await models.upsertStats(
        target,
        {
          accountId,
          firstOrderAt: orders.at(-1) ?? null,
          lastOrderAt: orders[0] ?? null,
          orderCount: orders.length,
          spentMinor: 0n,
          currency: null,
          refundCount: 0,
          refundedMinor: 0n,
        },
        T0,
      );
      await models.recordOrderFacts(target, { accountId, orderedAt: orders, marks }, KEEP_SINCE);
    }, target);
    return accountId;
  };
  const groupOf = async (rule: unknown, over: Partial<CustomerGroup> = {}) => {
    const id = ids.next<'CustomerGroup'>();
    const made = await inUnit(() =>
      groups.insert(market, {
        id,
        name: `${tag} ${id}`,
        description: null,
        kind: 'rule',
        rule: ruleOf(rule),
        archivedAt: null,
        createdByAccountId: admin,
        createdAt: T0,
        updatedAt: T0,
        version: 1,
        ...over,
      }),
    );
    expect(made).toBe('ok');
    return id;
  };
  /** Which of these customers the group holds; the list and both membership reads must agree. */
  const membersAmong = async (
    groupId: Id<'CustomerGroup'>,
    people: Readonly<Record<string, Id<'Account'>>>,
  ) => {
    const listed = await inUnit(() =>
      reader.ids(market, { selector: { ...BLANK, group: groupId }, now: T0, zone: 'UTC' }, 10_000),
    );
    const found = await inUnit(() => groups.find(market, groupId));
    expect(found?.memberCount).toBeNull();
    const rule = found?.rule ?? null;
    if (rule !== null) {
      expect(await inUnit(() => groups.countMatching(market, rule, T0))).toBe(listed.length);
    }
    const names: string[] = [];
    for (const [name, accountId] of Object.entries(people)) {
      const answer = await inUnit(() => groups.isMember(market, groupId, accountId, T0));
      expect([name, answer?.member]).toEqual([name, listed.includes(accountId)]);
      if (answer?.member === true) names.push(name);
    }
    const among = await inUnit(() =>
      groups.membersAmong(market, groupId, Object.values(people), T0),
    );
    expect(among).toMatchObject({ archived: false, version: found?.version });
    expect([...among!.accountIds].sort()).toEqual(names.map((name) => people[name]!).sort());
    return names;
  };

  it('tells newcomers, one-time, loyal and leaving customers apart, at the exact day', async () => {
    const people = {
      newcomer: await customer(),
      disabled: await customer({ status: 'disabled' }),
      unknown: await customer({ stats: false }),
      onceToday: await customer({ orders: [T0] }),
      once14: await customer({ orders: [daysAgo(14)] }),
      once14past: await customer({ orders: [daysAgo(14, 1)] }),
      thrice: await customer({ orders: [daysAgo(1), daysAgo(30), daysAgo(90)] }),
      thricePast: await customer({ orders: [daysAgo(1), daysAgo(30), daysAgo(90, 1)] }),
      gone: await customer({ orders: [daysAgo(61), daysAgo(62), daysAgo(63)] }),
    };
    const newcomers = await groupOf({ orders: { max: 0 } });
    expect(await membersAmong(newcomers, people)).toEqual(['newcomer']);
    const once = await groupOf({
      orders: { min: 1, max: 1 },
      lastOrder: { olderThanDays: 14 },
    });
    expect(await membersAmong(once, people)).toEqual(['once14past']);
    const loyal = await groupOf({ recentOrders: { min: 3, days: 90 } });
    expect(await membersAmong(loyal, people)).toEqual(['thrice', 'gone']);
    const leaving = await groupOf({ lastOrder: { olderThanDays: 60 } });
    expect(await membersAmong(leaving, people)).toEqual(['gone']);
    const back = await groupOf({ lastOrder: { olderThanDays: 13, withinDays: 14 } });
    expect(await membersAmong(back, people)).toEqual(['once14']);
  });

  it('matches an area and a category within their days, every condition together', async () => {
    const [north, south] = [`${tag}-north`, `${tag}-south`];
    const [meat, rice] = [ids.next<'Category'>(), ids.next<'Category'>()];
    const mark = (kind: 'area' | 'category', key: string, at = daysAgo(5)) => ({
      kind,
      key,
      lastOrderedAt: at,
    });
    const orders = [daysAgo(5)];
    const people = {
      northMeat: await customer({ orders, marks: [mark('area', north), mark('category', meat)] }),
      southMeat: await customer({ orders, marks: [mark('area', south), mark('category', meat)] }),
      northOld: await customer({ orders, marks: [mark('area', north, daysAgo(40))] }),
      nothingKnown: await customer({ orders }),
    };
    const areas = { codes: [north], days: 30 };
    const categories = { ids: [meat, rice], days: 30 };
    expect(await membersAmong(await groupOf({ areas }), people)).toEqual(['northMeat']);
    expect(await membersAmong(await groupOf({ areas: { ...areas, days: 60 } }), people)).toEqual([
      'northMeat',
      'northOld',
    ]);
    expect(await membersAmong(await groupOf({ categories }), people)).toEqual([
      'northMeat',
      'southMeat',
    ]);
    expect(await membersAmong(await groupOf({ areas, categories }), people)).toEqual(['northMeat']);
    // An area code is no category, and another Market's customers never count.
    await customer({ orders, marks: [mark('area', north)] }, other);
    const rule = ruleOf({ areas });
    expect(await inUnit(() => groups.countMatching(market, rule, T0))).toBe(1);
    expect(await inUnit(() => groups.countMatching(other, rule, T0), other)).toBe(1);
  });

  it('keeps an area once known, moves it with a newer order, and drops it after a year', async () => {
    const accountId = await customer();
    const record = (
      marks: readonly CustomerOrderMark[],
      keepSince = KEEP_SINCE,
      orderedAt: readonly Temporal.Instant[] = [],
    ) => inUnit(() => models.recordOrderFacts(market, { accountId, orderedAt, marks }, keepSince));
    const stored = async () =>
      (
        await sql.query<{ key: string; at: Date }>(
          `SELECT key, last_ordered_at AS at FROM customers.customer_order_marks
             WHERE market_id = $1 AND account_id = $2 ORDER BY key`,
          [market.marketId, accountId],
        )
      ).rows.map((row) => [row.key, row.at.toISOString()]);
    const iso = (at: Temporal.Instant) => new Date(at.epochMilliseconds).toISOString();
    const a = (at: Temporal.Instant) => ({ kind: 'area' as const, key: 'aa', lastOrderedAt: at });
    const b = (at: Temporal.Instant) => ({ kind: 'area' as const, key: 'bb', lastOrderedAt: at });

    await record([a(daysAgo(10))], KEEP_SINCE, [daysAgo(10)]);
    // The next sync can no longer tell the first area; it stays.
    await record([b(daysAgo(2))], KEEP_SINCE, [daysAgo(2), daysAgo(10)]);
    expect(await stored()).toEqual([
      ['aa', iso(daysAgo(10))],
      ['bb', iso(daysAgo(2))],
    ]);
    // An older delivery of the same event never moves it back.
    await record([a(daysAgo(1)), b(daysAgo(5))]);
    expect(await stored()).toEqual([
      ['aa', iso(daysAgo(1))],
      ['bb', iso(daysAgo(2))],
    ]);
    await record([], daysAgo(1));
    expect(await stored()).toEqual([['aa', iso(daysAgo(1))]]);
    // The recent orders are replaced: none were given last.
    const recent = await sql.query(
      'SELECT 1 FROM customers.customer_recent_orders WHERE market_id = $1 AND account_id = $2',
      [market.marketId, accountId],
    );
    expect(recent.rowCount).toBe(0);
  });

  it('changes a rule under the version, counts it live in the list, and counts its kind', async () => {
    const area = `${tag}-list`;
    const groupId = await groupOf({ areas: { codes: [area], days: 30 } });
    const before = await inUnit(() => groups.count(market, 'rule'));
    expect(await inUnit(() => groups.count(market))).toBeGreaterThanOrEqual(before);
    await customer({ marks: [{ kind: 'area', key: area, lastOrderedAt: daysAgo(3) }] });
    const row = async () =>
      (await inUnit(() => groups.list(market))).find((group) => group.id === groupId);
    expect(await row()).toMatchObject({ kind: 'rule', memberCount: null, version: 1 });
    const countOf = async () => {
      const rule = (await row())!.rule!;
      return inUnit(() => groups.countMatching(market, rule, T0));
    };
    expect(await countOf()).toBe(1);
    const change = {
      id: groupId,
      expectedVersion: 1,
      name: `${tag} changed`,
      description: null,
      rule: ruleOf({ areas: { codes: [area], days: 2 } }),
      archivedAt: null,
      updatedAt: T0,
    };
    expect(await inUnit(() => groups.update(market, change))).toBe('ok');
    expect(await inUnit(() => groups.update(market, change))).toBe('stale');
    expect(await row()).toMatchObject({ rule: change.rule, version: 2 });
    expect(await countOf()).toBe(0);
    // Each rule stays under its version, insert only.
    const entry = { groupId, version: 2, rule: change.rule, setAt: T0 };
    await inUnit(() => groups.recordRule(market, entry));
    await expect(inUnit(() => groups.recordRule(market, entry))).rejects.toThrow();
    await expect(
      sql.query('DELETE FROM customers.customer_group_rules WHERE group_id = $1', [groupId]),
    ).rejects.toThrow(/permission denied/);
  });

  it('says who of a page is in a manual group, when it is archived, and nothing of an unknown one', async () => {
    const [inside, outside] = [await customer(), await customer()];
    const groupId = await groupOf({ orders: { max: 0 } }, { kind: 'manual', rule: null });
    await inUnit(() => groups.addMembers(market, groupId, [inside], admin, T0));
    const among = (target = market) =>
      inUnit(() => groups.membersAmong(target, groupId, [outside, inside], T0), target);
    expect(await among()).toEqual({ accountIds: [inside], archived: false, version: 1 });
    expect(await among(other)).toBeNull();
    await sql.query('UPDATE customers.customer_groups SET archived_at = $2 WHERE id = $1', [
      groupId,
      T0.toString(),
    ]);
    expect(await among()).toMatchObject({ archived: true });
  });

  it('matches nobody with a rule it cannot read', async () => {
    const accountId = await customer();
    const groupId = await groupOf({ orders: { max: 0 } });
    await sql.query(
      `UPDATE customers.customer_groups SET rule = '{"v": 2, "everyone": true}' WHERE id = $1`,
      [groupId],
    );
    expect(await membersAmong(groupId, { someone: accountId })).toEqual([]);
    expect(await inUnit(() => groups.find(market, groupId))).toMatchObject({
      kind: 'rule',
      rule: null,
    });
  });

  it('refuses a rule on a manual group, a rule group without one, and a mark that is no code (CHECK)', async () => {
    const insert = (kind: string, rule: string | null) =>
      sql.query(
        `INSERT INTO customers.customer_groups (id, market_id, tenant_id, name, kind, rule,
           created_by_account_id, created_at, updated_at, version)
         VALUES ($1, $2, 'default', $3, $4, $5, $6, now(), now(), 1)`,
        [ids.next(), market.marketId, `${tag} ${ids.next()}`, kind, rule, admin],
      );
    await expect(insert('manual', '{"v":1}')).rejects.toThrow(/customer_groups_rule_check/);
    await expect(insert('rule', null)).rejects.toThrow(/customer_groups_rule_check/);
    await expect(insert('rule', '[]')).rejects.toThrow(/customer_groups_rule_check/);
    await expect(insert('rule', 'null')).rejects.toThrow(/customer_groups_rule_check/);
    const accountId = await customer();
    for (const [kind, key] of [
      ['area', '12 Some Street'],
      ['category', 'meat'],
      ['religion', 'x'],
    ]) {
      await expect(
        sql.query(
          `INSERT INTO customers.customer_order_marks
             (market_id, tenant_id, account_id, kind, key, last_ordered_at)
           VALUES ($1, 'default', $2, $3, $4, now())`,
          [market.marketId, accountId, kind, key],
        ),
      ).rejects.toThrow(/customer_order_marks_kind_key_check/);
    }
  });

  it('erasure takes the order facts with the directory row', async () => {
    const accountId = await customer({
      orders: [daysAgo(1)],
      marks: [{ kind: 'area', key: `${tag}-erased`, lastOrderedAt: daysAgo(1) }],
    });
    await inUnit(() => models.removeAllOf(market, accountId));
    for (const table of ['customer_recent_orders', 'customer_order_marks']) {
      const left = await sql.query(
        `SELECT 1 FROM customers.${table} WHERE market_id = $1 AND account_id = $2`,
        [market.marketId, accountId],
      );
      expect([table, left.rowCount]).toEqual([table, 0]);
    }
  });
});

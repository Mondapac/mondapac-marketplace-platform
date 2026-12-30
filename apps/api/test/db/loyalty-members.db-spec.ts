import { ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  applyFiledCorrection,
  correctMemberPoints,
} from '../../src/modules/loyalty/application/correction-flow';
import {
  setLiabilityAlert,
  viewLiability,
} from '../../src/modules/loyalty/application/liability-flow';
import type { LedgerDependencies } from '../../src/modules/loyalty/application/loyalty-dependencies';
import {
  customerPoints,
  customersWithPoints,
  exportMembers,
  listMembers,
  viewMember,
  type MemberListInput,
} from '../../src/modules/loyalty/application/member-list-flow';
import type { MembersDependencies } from '../../src/modules/loyalty/application/members-dependencies';
import {
  forgetBuyer,
  giveForOrder,
  settlePart,
} from '../../src/modules/loyalty/application/points-ledger';
import type { MemberPeers } from '../../src/modules/loyalty/application/ports/member-peers';
import { pointsFigures } from '../../src/modules/loyalty/application/points-figures-flow';
import { rewardJson } from '../../src/modules/loyalty/domain/rewards';
import { FakeTaxTopics } from '../support/fake-tax-topics';
import { ConfigLoyaltyPolicy } from '../../src/modules/loyalty/infrastructure/config-loyalty-policy';
import { PrismaActivityRepository } from '../../src/modules/loyalty/infrastructure/prisma-activity.repository';
import { PrismaCorrectionsRepository } from '../../src/modules/loyalty/infrastructure/prisma-corrections.repository';
import { PrismaMemberPointsReader } from '../../src/modules/loyalty/infrastructure/prisma-member-points.reader';
import { PrismaPointsRepository } from '../../src/modules/loyalty/infrastructure/prisma-points.repository';
import { PrismaProgramRepository } from '../../src/modules/loyalty/infrastructure/prisma-program.repository';
import { PrismaRedemptionRepository } from '../../src/modules/loyalty/infrastructure/prisma-redemption.repository';
import { PrismaShopPointsRepository } from '../../src/modules/loyalty/infrastructure/prisma-shop-points.repository';
import type { RevertRequest } from '../../src/platform/change-review/change-review';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../src/platform/market-context/tenant';
import { FakeStepUp } from '../support/step-up-fakes';
import { RecordingReview } from '../support/system-request-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';
import { truncateRefusal } from './truncate-support';

// The members of the points program, points by hand and what is owed, as the application role
// (marketing PR 6.6). Each Market runs under an id of its own; another one holds a member that must
// never show.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-03-10T09:00:00Z');
const [CHECK, DENIED, RESTRICT] = ['23514', '42501', '23001'];
const MONTH = '2027-03-01';

describe.each(TEST_MARKETS)('members of the points program in market %s (database)', (code) => {
  const market = testMarketContext(`${code}_MBR`, PLATFORM_TENANT_ID);
  const elsewhere = testMarketContext(`${code}_MBO`, PLATFORM_TENANT_ID);
  const { marketId } = market;
  const own = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).program(marketOf(code))!;
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const next = <K extends string>() => ids.next() as string as Id<K>;
  const admin = (accountId = next<'Account'>()): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId: next<'Session'>(),
        sellerId: null,
      }),
    );
  let db: Persistence;
  let sql: Client;
  let ledger: LedgerDependencies;
  let deps: MembersDependencies;
  const audited: AuditEntry[] = [];
  const levelsOf: (readonly Id<'Account'>[])[] = [];
  const names = new Map<string, { displayName: string; email: string }>();
  const people: MemberPeers = {
    names: (_context, asked) =>
      Promise.resolve(
        new Map(asked.flatMap((id) => (names.has(id) ? [[id, names.get(id)!]] : []))),
      ),
    search: (_context, term) =>
      Promise.resolve({
        accountIds: [...names]
          .filter(([, { displayName }]) => displayName.toLowerCase().includes(term.toLowerCase()))
          .map(([id]) => id as Id<'Account'>),
        capped: false,
      }),
    standing: () => Promise.resolve('other'),
  };
  /** The members of the list, by name: usable, waiting. */
  const members = {} as Record<'amina' | 'bilal' | 'carim' | 'dana' | 'erased', Id<'Account'>>;

  const give = async (
    accountId: Id<'Account'>,
    points: bigint,
    final: boolean,
    target = market,
    refundedGoods = 0n,
  ) => {
    const sellerOrderId = next<'SellerOrder'>();
    await giveForOrder(ledger, target, {
      orderId: next<'Order'>(),
      accountId,
      currency: own.currency,
      placedAt: T0,
      programVersion: 1,
      plan: null,
      rate: 100,
      month: MONTH,
      activities: null,
      parts: [{ sellerId: next<'Seller'>(), sellerOrderId, goods: points * 100n, points }],
    });
    if (final) {
      await settlePart(ledger, target, sellerOrderId, {
        refundedGoods,
        disputeLost: false,
        final: true,
      });
    }
  };
  const rows = async (statement: string, ...values: unknown[]) =>
    (await sql.query<Record<string, unknown>>(statement, [marketId, ...values])).rows;
  const list = async (input: MemberListInput = {}) => {
    const result = await listMembers(deps, admin(), input);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const shown = async (input?: MemberListInput) =>
    (await list(input)).items.map(({ name }) => name);
  const correct = (
    accountId: Id<'Account'>,
    points: number,
    context = admin(),
    key: string = next(),
  ) =>
    correctMemberPoints(deps, context, {
      accountId,
      points,
      reason: 'SERVICE_PROBLEM',
      note: 'late',
      requestKey: key,
    });
  const outcome = async (...given: Parameters<typeof correct>) => {
    const result = await correct(...given);
    return result.ok ? (result.value.request === null ? 'done' : 'filed') : result.error.code;
  };

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    const points = new PrismaPointsRepository(db.service, ids);
    ledger = {
      unitOfWork: db.unitOfWork,
      points,
      activities: new PrismaActivityRepository(db.service),
      shopPoints: new PrismaShopPointsRepository(db.service),
      ids,
      clock,
    };
    deps = {
      unitOfWork: db.unitOfWork,
      points,
      programs: new PrismaProgramRepository(db.service),
      redemptions: new PrismaRedemptionRepository(db.service),
      members: new PrismaMemberPointsReader(db.service),
      corrections: new PrismaCorrectionsRepository(db.service),
      peers: {
        adminNames: () => Promise.resolve(new Map()),
        settledAdmins: () => Promise.resolve(null),
        memberLevels: (_context: unknown, ids: readonly Id<'Account'>[]) => {
          levelsOf.push(ids);
          return Promise.resolve([
            { programId: 'c1', programName: 'Club', name: 'Gold', members: ids.length },
          ]);
        },
      } as unknown as MembersDependencies['peers'],
      people,
      policy: {
        program: () => ({ ...own, enabled: true }),
        inForce: () => Promise.resolve({ ...own, enabled: true }),
        inForceInUnit: () => Promise.resolve({ ...own, enabled: true }),
        taxConfirmed: () => Promise.resolve(true),
      },
      proposer: new RecordingReview().review('money', 'high'),
      sheetWriter: { xlsx: () => [] } as unknown as MembersDependencies['sheetWriter'],
      mayCorrect: { execute: () => Promise.resolve(ok(null)) },
      stepUp: new FakeStepUp(),
      audit: {
        record: (_context: unknown, entry: AuditEntry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      ids,
      clock,
    };
    await sql.query(
      `INSERT INTO loyalty.program_versions (market_id, tenant_id, version, currency, rates,
         rewards, expiry_months, worse, effective_from, published_at, published_by_account_id)
       SELECT m, $2, 1, $3, $4, $5, 12, false, $6, $6, $7 FROM unnest($1::text[]) AS m`,
      [
        [marketId, elsewhere.marketId],
        PLATFORM_TENANT_ID,
        own.currency,
        JSON.stringify({ rows: [{ fromMinor: 0, on: true, base: 100, plans: {} }] }),
        JSON.stringify([
          rewardJson({
            id: next<'LoyaltyReward'>(),
            on: true,
            points: 100,
            perMonth: null,
            perYear: null,
            benefit: { kind: 'STORE_CREDIT', amountMinor: 100n },
          }),
        ]),
        T0.toString(),
        next(),
      ],
    );
    for (const name of ['amina', 'bilal', 'carim', 'dana', 'erased'] as const) {
      members[name] = next<'Account'>();
      names.set(members[name], { displayName: name, email: `${name}@example.test` });
    }
    await give(members.amina, 300n, true);
    clock.set(T0.add({ hours: 1 }));
    await give(members.bilal, 100n, true);
    await give(members.bilal, 50n, false);
    clock.set(T0.add({ hours: 2 }));
    await give(members.carim, 700n, false);
    await give(members.dana, 20n, true);
    await give(members.erased, 40n, true);
    await forgetBuyer(
      { ...ledger, redemptions: deps.redemptions, corrections: deps.corrections },
      market,
      members.erased,
    );
    await give(next<'Account'>(), 999n, true, elsewhere);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  it('lists by points with names and counts, and leaves erased buyers to their own view', async () => {
    const page = await list();
    expect(page).toMatchObject({
      total: 4,
      counts: { all: 4, usable: 3, waiting: 2, short: 0, closed: 1 },
      open: true,
      names: 'shown',
    });
    expect(page.items.map(({ name, available, pending }) => [name, available, pending])).toEqual([
      ['amina', 300n, 0n],
      ['bilal', 100n, 50n],
      ['dana', 20n, 0n],
      ['carim', 0n, 700n],
    ]);
    expect(page.items[0]).toMatchObject({
      email: 'amina@example.test',
      lastChange: { kind: 'FINAL' },
      actions: ['view', 'correct'],
    });
    const closed = await list({ view: 'closed' });
    expect(closed.items).toMatchObject([{ accountId: members.erased, actions: ['view'] }]);
  });

  it('searches, filters, sorts and pages', async () => {
    expect(await shown({ q: 'BIL' })).toEqual(['bilal']);
    expect(await shown({ q: members.dana })).toEqual(['dana']);
    expect(await shown({ minPoints: '20', maxPoints: '100' })).toEqual(['bilal', 'dana']);
    expect(await shown({ minPending: '51' })).toEqual(['carim']);
    expect(await shown({ joinedFrom: T0.add({ minutes: 30 }).toString() })).toEqual([
      'bilal',
      'dana',
      'carim',
    ]);
    expect(await shown({ joinedTo: T0.add({ minutes: 30 }).toString() })).toEqual(['amina']);
    expect((await shown({ sort: 'pending' })).slice(0, 2)).toEqual(['carim', 'bilal']);
    expect(await shown({ sort: 'joined', direction: 'asc', pageSize: 1 })).toEqual(['amina']);
    expect(await shown({ page: 2, pageSize: 3 })).toEqual(['carim']);
    expect(await list({ paging: 'prev-next', pageSize: 3 })).toMatchObject({
      total: null,
      hasNext: true,
    });
    const refused = await listMembers(deps, admin(), {
      view: 'rich',
      q: 'x',
      minPoints: '5',
      maxPoints: '4',
      page: 40_000,
      pageSize: 100,
    });
    expect(refused).toMatchObject({
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'view' },
          { path: 'q' },
          { path: 'maxPoints', code: 'range' },
          { path: 'page' },
        ],
      },
    });
  });

  it('answers the customers list: every asked id, and who has points', async () => {
    const stranger = next<'Account'>();
    const read = await customerPoints(deps, admin(), [members.bilal, members.carim, stranger]);
    expect(read.ok && [...read.value.values()]).toEqual([
      { available: 100n, pending: 50n },
      { available: 0n, pending: 700n },
      { available: 0n, pending: 0n },
    ]);
    const all = await customersWithPoints(deps, admin(), 10);
    expect(all).toEqual(
      ok({ accountIds: [members.amina, members.bilal, members.dana].sort(), more: false }),
    );
    expect(await customersWithPoints(deps, admin(), 2)).toMatchObject({ value: { more: true } });
  });

  it('shows one member with the ledger, a page at a time', async () => {
    const view = async (accountId: Id<'Account'>, before?: string) => {
      const result = await viewMember(deps, admin(), { accountId, before });
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };
    const buyer = next<'Account'>();
    names.set(buyer, { displayName: 'farid', email: 'farid@example.test' });
    for (let i = 0; i < 27; i += 1) expect(await outcome(buyer, 1)).toBe('done');
    const first = await view(buyer);
    expect(first).toMatchObject({ member: { name: 'farid', available: 27n }, worthMinor: 27n });
    expect(first.entries).toHaveLength(25);
    expect(first.entries[0]).toMatchObject({
      seq: 27n,
      kind: 'CORRECTION',
      correction: { points: 1, reason: 'SERVICE_PROBLEM', note: 'late' },
    });
    const second = await view(buyer, first.next!.toString());
    expect(second.entries.map(({ seq }) => seq)).toEqual([2n, 1n]);
    expect(second.next).toBeNull();
    // Erased, the words about the buyer go and the ledger stays.
    await forgetBuyer(
      { ...ledger, redemptions: deps.redemptions, corrections: deps.corrections },
      market,
      buyer,
    );
    expect(
      await rows(
        `SELECT count(*)::int AS all, count(note)::int AS noted FROM loyalty.point_corrections
          WHERE market_id = $1 AND account_id = $2`,
        buyer,
      ),
    ).toEqual([{ all: 27, noted: 0 }]);
    expect(await outcome(buyer, 1)).toBe('loyalty.member-not-found');
  });

  it('corrects once for one key, whoever presses at once', async () => {
    const [buyer, key, context] = [next<'Account'>(), next(), admin()];
    const all = await Promise.all([1, 2, 3].map(() => outcome(buyer, 5, context, key)));
    expect(all).toEqual(['done', 'done', 'done']);
    expect(
      await rows(
        `SELECT available FROM loyalty.accounts WHERE market_id = $1 AND account_id = $2`,
        buyer,
      ),
    ).toEqual([{ available: '5' }]);
  });

  it('keeps both limits when corrections come at once', async () => {
    const { buyerMonthPoints, staffMonthPoints } = own.corrections!;
    const buyer = next<'Account'>();
    const half = Math.floor(buyerMonthPoints / 2);
    const three = await Promise.all([1, 2, 3].map(() => outcome(buyer, half)));
    expect(three.sort()).toEqual(['done', 'done', 'filed']);

    const one = admin();
    const buyers = Math.floor(staffMonthPoints / buyerMonthPoints);
    const many = await Promise.all(
      Array.from({ length: buyers + 2 }, () => outcome(next<'Account'>(), buyerMonthPoints, one)),
    );
    expect(many.filter((answer) => answer === 'done')).toHaveLength(buyers);
    expect(many.filter((answer) => answer === 'filed')).toHaveLength(2);
  });

  it('counts nobody a member before a first entry of the ledger', async () => {
    const before = (await list()).counts;
    const asked = next<'Account'>();
    expect(await outcome(asked, own.corrections!.buyerMonthPoints + 1)).toBe('filed');
    await forgetBuyer(
      { ...ledger, redemptions: deps.redemptions, corrections: deps.corrections },
      market,
      next<'Account'>(),
    );
    expect((await list()).counts).toEqual(before);
  });

  it('makes an approved correction once, with the request beside it', async () => {
    const buyer = next<'Account'>();
    const points = own.corrections!.buyerMonthPoints + 1;
    const request = {
      requestId: next<'SystemRequest'>(),
      subjectKind: 'loyalty.points-correction',
      subjectRef: buyer,
      before: { available: 0 },
      after: { action: 'correct', points, reason: 'OTHER', requestKey: next() },
    } as unknown as RevertRequest;
    const approve = async () => {
      const result = await db.unitOfWork.run(market, async () =>
        ok(await applyFiledCorrection(deps, admin(), request)),
      );
      return result.ok && result.value;
    };
    expect([await approve(), await approve()]).toEqual(['applied', 'changed-since']);
    expect(
      await rows(
        `SELECT points, note, system_request_id AS request FROM loyalty.point_corrections
          WHERE market_id = $1 AND account_id = $2`,
        buyer,
      ),
    ).toEqual([{ points, note: null, request: request.requestId }]);
  });

  it('gives an admin who may not see customers no names, and no export by name', async () => {
    const hidden = {
      ...deps,
      people: {
        ...people,
        names: () => Promise.resolve('denied' as const),
        search: () => Promise.resolve('denied' as const),
      },
    };
    expect(await listMembers(hidden, admin(), {})).toMatchObject({ value: { names: 'hidden' } });
    expect(await listMembers(hidden, admin(), { q: 'ami' })).toMatchObject({
      value: { names: 'hidden', items: [] },
    });
    expect(await exportMembers(hidden, admin(), { format: 'csv', q: 'ami' })).toMatchObject({
      error: { code: 'access.denied' },
    });
  });

  it('exports what the filter matches, or the chosen rows, and audits the count', async () => {
    const file = async (input: object) => {
      const result = await exportMembers(deps, admin(), { format: 'csv', ...input });
      if (!result.ok) throw new Error(result.error.code);
      let text = '';
      for await (const chunk of result.value.chunks) text += String(chunk);
      return text.replace('\uFEFF', '').trim().split('\r\n');
    };
    expect(await file({ columns: 'pending,email', view: 'waiting' })).toEqual([
      'Member,Points,Waiting points,Email',
      'bilal,100,50,bilal@example.test',
      'carim,0,700,carim@example.test',
    ]);
    expect(await file({ rowIds: [members.carim, members.amina] })).toEqual([
      'Member,Points',
      'carim,0',
      'amina,300',
    ]);
    expect(audited.at(-1)).toMatchObject({ action: 'loyalty.members.exported' });
    expect(JSON.stringify(audited.at(-1))).toContain('"rowCount":2');
  });

  it('adds up what is owed as the ledger does, in its own Market', async () => {
    const read = await viewLiability(deps, admin());
    if (!read.ok) throw new Error(read.error.code);
    const [sums] = await rows(
      `SELECT sum(available_delta) FILTER (WHERE a.closed_at IS NULL)::text AS usable,
              sum(pending_delta) FILTER (WHERE a.closed_at IS NULL)::text AS pending
         FROM loyalty.point_entries e
         JOIN loyalty.accounts a USING (market_id, account_id) WHERE market_id = $1`,
    );
    const { totals, owed, owedMinor, months } = read.value;
    expect([totals.usable.toString(), totals.pending.toString()]).toEqual([
      sums!.usable,
      sums!.pending,
    ]);
    // 100 points give 100 minor units.
    expect([owed, owedMinor]).toEqual([totals.usable, totals.usable]);
    expect(months.map(({ month }) => month)).toEqual([MONTH, '2027-02-01']);
    expect(months[0]!.moved).toMatchObject({ given: 1210n, used: 0n, takenBack: 0n });
    expect(months[1]!.moved.given).toBe(0n);

    const level = (levelMinor: string) =>
      setLiabilityAlert(deps, admin(), { levelMinor, expectedVersion: 0 });
    const both = await Promise.all([level('1'), level('2')].map((one) => one.catch(() => null)));
    expect(both.filter((one) => one?.ok === true)).toHaveLength(1);
    expect(await viewLiability(deps, admin())).toMatchObject({ value: { passed: true } });
  });

  it('counts for Analytics what the report counts, with how many buyers it is of', async () => {
    const report = await viewLiability(deps, admin());
    const month = { from: T0.subtract({ hours: 1 }), to: T0.add({ hours: 24 }) };
    const read = await pointsFigures(deps, admin(), month);
    if (!report.ok || !read.ok || read.value === null) throw new Error('not read');
    const { totals, owed, owedMinor, passed, months } = report.value;
    expect(read.value).toMatchObject({
      open: true,
      currency: own.currency,
      given: { points: months[0]!.moved.given, buyers: 5 },
      used: { points: 0n, buyers: 0 },
      owed: { points: owed, minor: owedMinor, passed },
      pending: { points: totals.pending, buyers: 2 },
      levels: [{ name: 'Gold', members: read.value.members }],
    });
    const asked = levelsOf.at(-1)!;
    const open = await rows(
      `SELECT account_id AS id FROM loyalty.accounts
        WHERE market_id = $1 AND closed_at IS NULL AND last_seq > 0`,
    );
    expect([...asked].sort()).toEqual(open.map(({ id }) => id).sort());
    expect(asked).toContain(members.dana);
    expect(asked).not.toContain(members.erased);
    // Before the first points nothing had moved.
    const before = { from: T0.subtract({ hours: 48 }), to: T0.subtract({ hours: 24 }) };
    expect(await pointsFigures(deps, admin(), before)).toMatchObject({
      value: { given: { points: 0n, buyers: 0 }, pending: { points: totals.pending } },
    });
    expect(
      await deps.unitOfWork.run(market, async () =>
        ok(await deps.members.movers(market, 'PENDING', month.from, month.to, 2)),
      ),
    ).toEqual(ok(2));
  });

  it('adds up the points that end soon, of open accounts with an end to come', async () => {
    const ending = () =>
      db.unitOfWork.run(market, async () => ok(await deps.members.ending(market, T0)));
    const end = (accountId: Id<'Account'>, at: Temporal.Instant | null) =>
      rows(
        'UPDATE loyalty.accounts SET ends_at = $3 WHERE market_id = $1 AND account_id = $2',
        accountId,
        at?.toString() ?? null,
      );
    expect(await ending()).toEqual(ok({ points: 0n, buyers: 0 }));
    const [{ available }] = (await rows(
      'SELECT available FROM loyalty.accounts WHERE market_id = $1 AND account_id = $2',
      members.amina,
    )) as [{ available: string }];
    await end(members.amina, T0.add({ hours: 240 }));
    await end(members.bilal, T0.subtract({ hours: 1 }));
    await sql.query('UPDATE loyalty.accounts SET ends_at = $2 WHERE market_id = $1', [
      elsewhere.marketId,
      T0.add({ hours: 240 }).toString(),
    ]);
    try {
      expect(await ending()).toEqual(ok({ points: BigInt(available), buyers: 1 }));
    } finally {
      await end(members.amina, null);
      await end(members.bilal, null);
    }
  });

  describe('what the database refuses', () => {
    const together = async (...statements: readonly (readonly [string, unknown[]])[]) => {
      await sql.query('BEGIN');
      try {
        for (const [statement, values] of statements) await sql.query(statement, values);
        await sql.query('COMMIT');
        return 'committed';
      } catch (error) {
        await sql.query('ROLLBACK');
        return (error as { code: string }).code;
      }
    };
    const change = (statement: string) => together([statement, []]);

    it('a correction without its entry, or with other points', async () => {
      const insert = (points: number): readonly [string, unknown[]] => [
        `INSERT INTO loyalty.point_corrections (id, market_id, tenant_id, account_id, points, reason,
           request_key, month, by_account_id, created_at)
         VALUES ($1, $2, 'default', $3, $4, 'OTHER', $5, '${MONTH}', $6, now())`,
        [next(), marketId, members.amina, points, next(), next()],
      ];
      expect(await together(insert(5))).toBe(CHECK);
      const id = next();
      const [balance] = await rows(
        `SELECT available, pending, last_seq + 1 AS seq FROM loyalty.accounts
          WHERE market_id = $1 AND account_id = $2`,
        members.amina,
      );
      const correction = insert(5);
      correction[1][0] = id;
      const after = Number(balance!.available) + 6;
      const other = await together(
        correction,
        [
          `INSERT INTO loyalty.point_entries (id, market_id, tenant_id, account_id, seq, kind,
             pending_delta, available_delta, pending_after, available_after, source_kind, source_id,
             source_step, correction_id, recorded_at)
           VALUES ($1, $2, 'default', $3, $4, 'CORRECTION', 0, 6, $5, $6, 'CORRECTION', $7, 0, $7, now())`,
          [next(), marketId, members.amina, balance!.seq, balance!.pending, after, id],
        ],
        [
          'UPDATE loyalty.accounts SET available = $3, last_seq = $4 WHERE market_id = $1 AND account_id = $2',
          [marketId, members.amina, after, balance!.seq],
        ],
      );
      expect(other).toBe(CHECK);
      expect(await together(insert(0))).toBe(CHECK);
    });

    it('a change of a correction or a smaller month, and any removal, whoever asks', async () => {
      await outcome(members.dana, 1);
      const of = `WHERE market_id = '${marketId}'`;
      const table = 'loyalty.point_corrections';
      expect(await change(`UPDATE ${table} SET points = 9 ${of}`)).toBe(DENIED);
      expect(await change(`UPDATE ${table} SET note = 'other' ${of}`)).toBe(RESTRICT);
      expect(await change(`UPDATE loyalty.correction_months SET points = 0 ${of}`)).toBe(RESTRICT);
      expect(await change(`UPDATE loyalty.liability_alerts SET level_minor = 9 ${of}`)).toBe(
        DENIED,
      );
      const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      try {
        for (const name of ['point_corrections', 'correction_months', 'liability_alerts']) {
          expect(await change(`DELETE FROM loyalty.${name} ${of}`)).toBe(DENIED);
          await expect(owner.query(`DELETE FROM loyalty.${name} ${of}`)).rejects.toMatchObject({
            code: RESTRICT,
          });
          expect(await truncateRefusal(owner, `loyalty.${name}`)).toBe(RESTRICT);
        }
        await expect(owner.query(`UPDATE ${table} SET points = 9 ${of}`)).rejects.toMatchObject({
          code: RESTRICT,
        });
      } finally {
        await owner.end();
      }
    });
  });
});

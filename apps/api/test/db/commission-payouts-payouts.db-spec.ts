import { randomUUID } from 'node:crypto';
import { PrismaCommissionDocumentRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-document.repository';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { AuditEntry } from '@mondapac/shared-kernel';
import { AllowingStepUp } from '../support/commission-payouts-fakes';
import {
  FakeAdminNames,
  FakeOrderLabels,
  FakeSellerNames,
  RecordingSecurityEvents,
} from '../support/commission-payouts-dispute-fakes';
import {
  FixedPayoutPolicy,
  ScriptedAccess,
  ScriptedPayments,
  ScriptedPrerequisites,
} from '../support/commission-payouts-payout-fakes';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import type { PayoutDependencies } from '../../src/modules/commission-payouts/application/payout-dependencies';
import { approvePayout } from '../../src/modules/commission-payouts/application/payout-admin-flow';
import {
  applyTransferChange,
  reconcileInstructions,
} from '../../src/modules/commission-payouts/application/payout-reconcile-flow';
import { runPayouts } from '../../src/modules/commission-payouts/application/payout-run-flow';
import { PayoutTermsResolver } from '../../src/modules/commission-payouts/application/payout-terms-resolver';
import type { LedgerEntry } from '../../src/modules/commission-payouts/domain/ledger';
import { netBySellerOrder as pureNetBySellerOrder } from '../../src/modules/commission-payouts/domain/ledger';
import {
  approve,
  approveSplit,
  moveTo,
  openPayout,
  openSplit,
  type Payout,
  type PayoutItem,
} from '../../src/modules/commission-payouts/domain/payout';
import { ConfigCommissionPolicy } from '../../src/modules/commission-payouts/infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../../src/modules/commission-payouts/infrastructure/config-payout-terms-policy';
import { PrismaEligibilityAnchorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-eligibility-anchor.repository';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaPayoutFundingRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-funding.repository';
import { PrismaPayoutCursorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-cursor.repository';
import { PrismaPayoutHoldRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-hold.repository';
import { PrismaMarketCommissionRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-market-commission.repository';
import { PrismaSellerSettingRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-seller-setting.repository';
import type { VoidedPart } from '../../src/modules/commission-payouts/application/ports/payout.repository';
import { PrismaPayoutRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout.repository';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { insertCommissionTaxRows } from './commission-tax-rows';
import { migrationSql } from './migration-support';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { payoutRunOwnerTestDatabaseUrl, payoutRunTestDatabaseUrl } from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Package 6d on PostgreSQL, in both Market fixtures, on its own copy of the run database: the
// payouts, their items and the schedule cursors (CHECKs, the guard triggers, the unique indexes,
// the grants), the repositories, and the payout run end to end on the real stores with only the
// other modules' answers scripted.

const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const RESTRICT = '23001';
const UNIQUE = '23505';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const FIXTURES = {
  AU: { zone: 'Australia/Sydney', currency: 'AUD', runAt: '2026-10-20T00:00:00Z', minimum: 5000n },
  ZZ: { zone: 'Asia/Tokyo', currency: 'JPY', runAt: '2026-10-15T06:00:00Z', minimum: 3000n },
} as const;

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    this.entries.push(entry);
    return Promise.resolve();
  }
}

describe.each(TEST_MARKETS)('payouts in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const fixture = FIXTURES[code];
  const currency = fixture.currency;
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let payouts: PrismaPayoutRepository;
  let cursors: PrismaPayoutCursorRepository;
  let anchors: PrismaEligibilityAnchorRepository;
  let holds: PrismaPayoutHoldRepository;
  let ledger: PrismaLedgerRepository;
  let sellerSettings: PrismaSellerSettingRepository;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: payoutRunTestDatabaseUrl() });
    payouts = new PrismaPayoutRepository(db.service);
    cursors = new PrismaPayoutCursorRepository(db.service);
    anchors = new PrismaEligibilityAnchorRepository(db.service);
    holds = new PrismaPayoutHoldRepository(db.service);
    ledger = new PrismaLedgerRepository(db.service);
    sellerSettings = new PrismaSellerSettingRepository(db.service);
    sql = new Client({ connectionString: payoutRunTestDatabaseUrl() });
    owner = new Client({ connectionString: payoutRunOwnerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );

  const newPayout = (
    sellerId: Id<'Seller'>,
    items: readonly PayoutItem[],
    overrides: { netted?: bigint; firstPayout?: boolean; mode?: 'AUTO' | 'MANUAL' } = {},
  ): Payout =>
    openPayout({
      id: ids.next<'Payout'>(),
      sellerId,
      currency,
      items,
      netted: overrides.netted ?? 0n,
      approvalMode: overrides.mode ?? 'AUTO',
      firstPayout: overrides.firstPayout ?? false,
      minimum: fixture.minimum,
      slotAt: T0,
      now: T0,
    });
  const item = (amount: bigint): PayoutItem => ({
    sellerOrderId: ids.next<'SellerOrder'>(),
    amount,
  });
  const store = (payout: Payout, items: readonly PayoutItem[]) =>
    value(market, () => payouts.insert(market, payout, items));

  // --- a payout in several transfers ------------------------------------------------------------

  describe('the parts of a split', () => {
    const LIMIT = 10_000n;
    const admin = ids.next<'Account'>();
    const splitOf = (amounts: readonly bigint[], sellerId = ids.next<'Seller'>(), at = T0) =>
      openSplit({
        sellerId,
        currency,
        items: amounts.map(item),
        netted: 0n,
        approvalMode: 'AUTO',
        firstPayout: false,
        minimum: fixture.minimum,
        slotAt: at,
        now: at,
        splitId: ids.next<'PayoutSplit'>(),
        limit: LIMIT,
        nextId: () => ids.next<'Payout'>(),
      });
    type Parts = ReturnType<typeof splitOf>;
    const storeParts = (parts: Parts) =>
      value(market, async () => {
        for (const part of parts) await payouts.insert(market, part.payout, part.items);
      });
    const change = (before: Payout, after: Payout) =>
      value(market, () => payouts.change(market, before, after));
    /** Stored, approved by one admin. */
    const approvedParts = async (amounts: readonly bigint[]): Promise<readonly Payout[]> => {
      const parts = splitOf(amounts);
      await storeParts(parts);
      const before = parts.map((part) => part.payout);
      const approved = approveSplit(
        before,
        before[0]!.split!.total,
        amounts.some((amount) => amount > LIMIT) ? 'order-checked' : null,
        admin,
        T0,
      );
      if (!approved.ok) throw new Error(approved.error.code);
      await value(market, async () => {
        for (const [i, part] of approved.value.entries()) {
          expect(await payouts.change(market, before[i]!, part)).toBe(true);
        }
      });
      return approved.value;
    };
    /** The part on its way to `paid`, each step in a unit of its own; the last one is not written. */
    const upToPaid = async (part: Payout) => {
      const instructing = moveTo(part, 'instructing', T0, { instructingAt: T0 });
      await change(part, instructing);
      const instructed = moveTo(instructing, 'instructed', T0, {
        transferExecutionId: randomUUID(),
      });
      await change(instructing, instructed);
      return { instructed, paid: moveTo(instructed, 'paid', T0) };
    };
    const raw = (payoutId: string, set: string, params: readonly unknown[] = []) =>
      codeOf(
        sql.query(
          `UPDATE commission_payouts.payouts SET ${set}, version = version + 1
            WHERE market_id = '${code}' AND id = $1`,
          [payoutId, ...params],
        ),
      );
    /** Ends what a test left waiting, so no other test meets it; in milliseconds, as the app writes. */
    const end = async (sellerId: Id<'Seller'>) => {
      await sql.query(
        `UPDATE commission_payouts.payouts SET state = 'voided', outcome_code = 'voided.hold',
                state_changed_at = date_trunc('milliseconds', now()), version = version + 1
          WHERE market_id = $1 AND seller_id = $2
            AND state IN ('awaiting-approval', 'queued', 'approved')`,
        [code, sellerId],
      );
    };

    it('stores the parts together, finds them in order and keeps every other payout out', async () => {
      const parts = splitOf([9000n, 8000n, 12_000n]);
      const sellerId = parts[0]!.payout.sellerId;
      await storeParts(parts);
      const read = await value(market, () => payouts.findSplit(market, parts[0]!.payout.split!.id));
      expect(read.map((part) => part.payout)).toEqual(parts.map((part) => part.payout));
      expect(await value(market, () => payouts.findLive(market, sellerId))).toEqual(
        parts[0]!.payout,
      );
      expect(
        await value(other, () => payouts.findSplit(other, parts[0]!.payout.split!.id)),
      ).toEqual([]);
      const more = [item(6000n)];
      // Settled by netting is never live: only the queued parts keep it out.
      const settled = newPayout(sellerId, more, { netted: 6000n });
      expect(await codeOf(store(settled, more))).not.toBe('allowed');
      expect(await value(market, () => payouts.hasStoppedSplit(market, sellerId))).toBe(false);
      await end(sellerId);
      expect(await value(market, () => payouts.hasStoppedSplit(market, sellerId))).toBe(true);
      expect(await codeOf(store(settled, more))).toBe('allowed');
    });

    it('refuses a split with a part missing, or whose parts do not add up', async () => {
      const parts = splitOf([9000n, 8000n]);
      expect(await codeOf(storeParts([parts[0]!]))).not.toBe('allowed');
      const [first, second] = parts;
      const wrong = { ...second!.payout, split: { ...second!.payout.split!, total: 18_000n } };
      expect(await codeOf(storeParts([first!, { ...second!, payout: wrong }]))).not.toBe('allowed');
      expect(await value(market, () => payouts.find(market, first!.payout.id))).toBeNull();
    });

    it('starts a part only when all are approved and the one before it is paid', async () => {
      const [first, second] = await approvedParts([9000n, 8000n]);
      const release = `state = 'approved', state_changed_at = now()`;
      expect(await raw(second!.id, release)).toBe(RESTRICT);
      const { instructed, paid } = await upToPaid(first!);
      expect(await raw(second!.id, release)).toBe(RESTRICT);
      // Paid without the next part started would leave the money waiting for nothing.
      expect(await codeOf(change(instructed, paid))).not.toBe('allowed');
      await value(market, async () => {
        expect(await payouts.change(market, instructed, paid)).toBe(true);
        expect(await payouts.change(market, second!, moveTo(second!, 'approved', T0))).toBe(true);
      });
      expect(await value(market, () => payouts.hasStoppedSplit(market, first!.sellerId))).toBe(
        false,
      );
      const last = await upToPaid(moveTo(second!, 'approved', T0));
      await change(last.instructed, last.paid);
      expect(await value(market, () => payouts.hasStoppedSplit(market, first!.sellerId))).toBe(
        false,
      );
    });

    it('covers every part with one approval, and says why above the limit', async () => {
      const parts = splitOf([9000n, 12_000n]);
      await storeParts(parts);
      const [first, second] = parts.map((part) => part.payout);
      const approval = `approved_by = $2, approved_at = now(), approved_transfer_minor = transfer_minor`;
      // One part alone, and a part above the limit without its reason.
      expect(
        await raw(first!.id, `state = 'approved', state_changed_at = now(), ${approval}`, [admin]),
      ).toBe(CHECK);
      expect(await raw(second!.id, approval, [admin])).toBe(CHECK);
      expect(await raw(second!.id, `above_limit_reason = 'order-checked'`)).toBe(RESTRICT);
      await end(first!.sellerId);
      const [, large] = await approvedParts([9000n, 12_000n]);
      expect(large!.aboveLimitReason).toBe('order-checked');
      expect(await raw(large!.id, `above_limit_reason = 'buyer-confirmed'`)).toBe(RESTRICT);
      expect(await raw(large!.id, `limit_minor = 20000`)).toBe(NO_PRIVILEGE);
      // The parts end together or not at all.
      expect(
        await raw(
          large!.id,
          `state = 'voided', outcome_code = 'voided.hold', state_changed_at = now()`,
        ),
      ).toBe(CHECK);
      const since = Temporal.Now.instant().subtract({ minutes: 5 });
      await end(large!.sellerId);
      // Payments' permit of the large one is found by when it was voided, page by page: these
      // parts were made at T0.
      const voidedIn = async (target: MarketContext) => {
        const found: VoidedPart[] = [];
        for (;;) {
          const page = await value(target, () =>
            payouts.listVoidedParts(target, since, found.at(-1) ?? null, 100),
          );
          found.push(...page);
          if (page.length < 100) return found;
        }
      };
      const voided = await voidedIn(market);
      expect(voided.find((part) => part.payoutId === large!.id)).toMatchObject({
        aboveLimit: true,
      });
      expect(voided.some((part) => !part.aboveLimit)).toBe(true);
      expect((await voidedIn(other)).map((part) => part.payoutId)).not.toContain(large!.id);
      const [one] = await value(market, () => payouts.listVoidedParts(market, since, null, 1));
      const [two] = await value(market, () => payouts.listVoidedParts(market, since, one!, 1));
      expect(two!.payoutId).not.toBe(one!.payoutId);
    });

    it('keeps the split when the migration is asked to go down', async () => {
      const down = migrationSql('20261225188310_payouts_above_limit_split', 'down.sql');
      const parts = await approvedParts([9000n, 8000n]);
      await expect(owner.query(down)).rejects.toThrow(/cannot be reversed/);
      await owner.query('ROLLBACK');
      expect(await value(market, () => payouts.find(market, parts[0]!.id))).not.toBeNull();
      await end(parts[0]!.sellerId);
    });
  });

  // --- the journal of payout money --------------------------------------------------------------

  describe('the journal of payout money', () => {
    interface Posting {
      readonly kind: string;
      readonly seq: number;
      readonly transfer: string | null;
      /** payable, in transit, receivable, cash. */
      readonly legs: readonly number[];
      readonly at: Date;
    }
    const journal = async (payoutId: string): Promise<readonly Posting[]> => {
      const { rows } = await sql.query<Record<string, string> & { at: Date; seq: number }>(
        `SELECT kind, seq, transfer_execution_id AS transfer, posted_at AS at, payable_minor AS a,
                in_transit_minor AS b, receivable_minor AS c, cash_minor AS d
           FROM commission_payouts.payout_postings
          WHERE market_id = $1 AND payout_id = $2 ORDER BY posted_at, kind, seq`,
        [market.marketId, payoutId],
      );
      return rows.map((row) => ({
        kind: row.kind!,
        seq: row.seq,
        transfer: row.transfer ?? null,
        legs: [row.a, row.b, row.c, row.d].map(Number),
        at: row.at,
      }));
    };
    const at = (minutes: number) => T0.add({ minutes });
    const date = (minutes: number) => new Date(at(minutes).epochMilliseconds);
    const change = (from: Payout, to: Payout) =>
      value(market, () => payouts.change(market, from, to));
    /** An AUTO payout of 20,000 with 2,000 netted, sent to payments. */
    const sent = async (sellerId = ids.next<'Seller'>()) => {
      const items = [item(20000n)];
      const payout = newPayout(sellerId, items, { netted: 2000n });
      await store(payout, items);
      return payout;
    };
    const lost = async (sellerId?: Id<'Seller'>) => {
      const payout = await sent(sellerId);
      const ended = moveTo(payout, 'not-sent', at(5), { outcomeCode: 'payout-unwound' });
      await change(payout, ended);
      return ended;
    };
    const post = (payout: Payout, over: Record<string, unknown> = {}, client: Client = sql) => {
      const row: Record<string, unknown> = {
        market_id: market.marketId,
        payout_id: payout.id,
        kind: 'transfer-after-abandon',
        seq: 1,
        tenant_id: market.tenantId,
        seller_id: payout.sellerId,
        currency,
        payable_minor: 0,
        in_transit_minor: 0,
        receivable_minor: 18000,
        cash_minor: -18000,
        transfer_execution_id: randomUUID(),
        posted_at: new Date(),
        ...over,
      };
      const names = Object.keys(row);
      return codeOf(
        client.query(
          `INSERT INTO commission_payouts.payout_postings (${names.join(', ')})
           VALUES (${names.map((_n, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        ),
      );
    };

    it('writes a balanced row when a payout is sent, paid, given up or failed, and none for its fence', async () => {
      const paid = await sent();
      expect(await journal(paid.id)).toEqual([
        {
          kind: 'payout-instructed',
          seq: 1,
          transfer: null,
          legs: [20000, -18000, -2000, 0],
          at: date(0),
        },
      ]);
      // The fence rewrites the row in the same state.
      const fenced = { ...paid, abandonedAt: at(1), version: paid.version + 1 };
      await change(paid, fenced);
      expect(await journal(paid.id)).toHaveLength(1);

      const transferExecutionId = randomUUID();
      const instructed = moveTo(fenced, 'instructed', at(2), { transferExecutionId });
      await change(fenced, instructed);
      expect(await journal(paid.id)).toHaveLength(1);
      await change(instructed, moveTo(instructed, 'paid', at(3)));
      expect((await journal(paid.id))[1]).toEqual({
        kind: 'transfer-settled',
        seq: 1,
        transfer: transferExecutionId,
        legs: [0, 18000, 0, -18000],
        at: date(3),
      });

      const failed = await sent();
      const other = moveTo(failed, 'instructed', at(1), { transferExecutionId: randomUUID() });
      await change(failed, other);
      await change(other, moveTo(other, 'failed', at(2), { outcomeCode: 'transfer-failed' }));
      const unwound = {
        kind: 'payout-unwound',
        seq: 1,
        transfer: null,
        legs: [-20000, 18000, 2000, 0],
      };
      expect((await journal(failed.id))[1]).toEqual({ ...unwound, at: date(2) });
      expect((await journal((await lost()).id))[1]).toEqual({ ...unwound, at: date(5) });
    });

    it('posts netting at once, and nothing for a payout that waits or is voided', async () => {
      const sellerId = ids.next<'Seller'>();
      const items = [item(4000n)];
      const netted = newPayout(sellerId, items, { netted: 4000n });
      await store(netted, items);
      expect(await journal(netted.id)).toMatchObject([
        { kind: 'payout-netting', legs: [4000, 0, -4000, 0] },
      ]);

      const more = [item(20000n)];
      const waiting = newPayout(sellerId, more, { mode: 'MANUAL' });
      await store(waiting, more);
      const approval = approve(waiting, waiting.transfer, ids.next<'Account'>(), at(1));
      if (!approval.ok) throw new Error(approval.error.code);
      const approved = approval.value;
      await change(waiting, approved);
      expect(await journal(waiting.id)).toEqual([]);
      const sending = moveTo(approved, 'instructing', at(2), { instructingAt: at(2) });
      await change(approved, sending);
      expect(await journal(waiting.id)).toMatchObject([{ kind: 'payout-instructed', at: date(2) }]);
      await change(sending, moveTo(sending, 'not-sent', at(3), { outcomeCode: 'x' }));

      const third = newPayout(sellerId, more, { mode: 'MANUAL' });
      await store(third, more);
      await change(third, moveTo(third, 'voided', at(4), { outcomeCode: 'plan-changed' }));
      expect(await journal(third.id)).toEqual([]);
    });

    it('posts a payout that gives money back as owed no more, also with no order in it', async () => {
      const sellerId = ids.next<'Seller'>();
      const items = [item(20000n)];
      const both = newPayout(sellerId, items, { netted: -3000n });
      await store(both, items);
      expect(await journal(both.id)).toMatchObject([
        { kind: 'payout-instructed', legs: [20000, -23000, 3000, 0] },
      ]);
      expect((await value(market, () => payouts.position(market, sellerId))).nettedTotal).toBe(
        -3000n,
      );
      // It did not pay, so the money is owed again.
      await change(both, moveTo(both, 'not-sent', at(1), { outcomeCode: 'payout-unwound' }));
      expect((await journal(both.id))[1]).toMatchObject({ legs: [-20000, 23000, -3000, 0] });
      expect((await value(market, () => payouts.position(market, sellerId))).nettedTotal).toBe(0n);

      const only = newPayout(sellerId, [], { netted: -6000n });
      await store(only, []);
      expect(await value(market, () => payouts.findWithItems(market, only.id))).toMatchObject({
        payout: { gross: 0n, netted: -6000n, transfer: 6000n },
        items: [],
      });
      expect(await journal(only.id)).toMatchObject([
        { kind: 'payout-instructed', legs: [0, -6000, 6000, 0] },
      ]);
    });

    it('keeps a payout that gave money back when the migration is asked to go down', async () => {
      const payout = newPayout(ids.next<'Seller'>(), [], { netted: -6000n });
      await store(payout, []);
      const down = migrationSql('20261225194100_payouts_give_back', 'down.sql');
      await expect(owner.query(down)).rejects.toThrow(/cannot be reversed/);
      await owner.query('ROLLBACK');
      expect(await value(market, () => payouts.find(market, payout.id))).not.toBeNull();
    });

    it('keeps a late transfer and its returns, and adds them to what the seller owes', async () => {
      const payout = await lost();
      const { sellerId } = payout;
      const transfer = randomUUID();
      const owed = async () =>
        (await value(market, () => payouts.position(market, sellerId))).lateTransfers;
      const read = () => value(market, () => payouts.findLateTransfer(market, payout.id));
      expect(await owed()).toEqual(new Map());
      expect(await read()).toBeNull();

      await value(market, () => payouts.postLateTransfer(market, payout, transfer, at(10)));
      expect(await owed()).toEqual(new Map([[currency, 18000n]]));
      for (const [amount, minutes] of [
        [5000n, 11],
        [13000n, 12],
      ] as const) {
        const late = (await read())!;
        await value(market, () =>
          payouts.postLateReturn(market, payout, late, amount, at(minutes)),
        );
      }
      expect(await read()).toEqual({
        transferExecutionId: transfer,
        amount: 18000n,
        returned: 18000n,
        returns: 2,
        postedAt: at(10),
      });
      expect(await owed()).toEqual(new Map([[currency, 0n]]));
      expect((await value(other, () => payouts.position(other, sellerId))).lateTransfers.size).toBe(
        0,
      );
      // Nothing is left to return.
      expect(
        await post(payout, {
          kind: 'late-transfer-returned',
          seq: 3,
          receivable_minor: -1,
          cash_minor: 1,
          transfer_execution_id: transfer,
        }),
      ).toBe(RESTRICT);
    });

    it('takes a late transfer only as the payout says, once, and for a payout that was not sent', async () => {
      const payout = await lost();
      const transfer = randomUUID();
      // Another amount, seller, Market, tenant or currency; out of balance; other accounts.
      expect(await post(payout, { receivable_minor: 17999, cash_minor: -17999 })).toBe(RESTRICT);
      expect(await post(payout, { receivable_minor: 17999 })).not.toBe('allowed');
      expect(await post(payout, { seller_id: randomUUID() })).toBe('23503');
      expect(await post(payout, { currency: 'XXX' })).toBe('23503');
      expect(await post(payout, { market_id: other.marketId })).toBe(RESTRICT);
      expect(await post(payout, { tenant_id: 'another' })).toBe(RESTRICT);
      expect(await post(payout, { payable_minor: 18000, receivable_minor: 0 })).not.toBe('allowed');
      expect(await post(payout, { transfer_execution_id: null })).toBe(CHECK);
      expect(await post(payout, { seq: 2 })).toBe(CHECK);
      expect(await post(payout, { kind: 'gift' })).toBe(RESTRICT);
      // The trigger's kinds cannot be written for a state the payout is not in.
      expect(
        await post(payout, {
          kind: 'transfer-settled',
          in_transit_minor: 18000,
          receivable_minor: 0,
        }),
      ).toBe(RESTRICT);
      // A return without a late transfer.
      const back = {
        kind: 'late-transfer-returned',
        receivable_minor: -1,
        cash_minor: 1,
        transfer_execution_id: transfer,
      };
      expect(await post(payout, back)).toBe(RESTRICT);

      expect(await post(payout, { transfer_execution_id: transfer })).toBe('allowed');
      expect(await post(payout)).toBe(UNIQUE);
      expect(await post(await lost(), { transfer_execution_id: transfer })).toBe(UNIQUE);
      // A return of another transfer, out of turn, or of nothing.
      expect(await post(payout, { ...back, transfer_execution_id: randomUUID() })).toBe(RESTRICT);
      expect(await post(payout, { ...back, seq: 2 })).toBe(RESTRICT);
      expect(await post(payout, { ...back, receivable_minor: 0, cash_minor: 0 })).toBe(CHECK);
      expect(await post(payout, back)).toBe('allowed');

      // A payout on its way, and a transfer another payout holds.
      const live = await sent();
      expect(await post(live)).toBe(RESTRICT);
      const holds = moveTo(live, 'instructed', at(1), { transferExecutionId: randomUUID() });
      await change(live, holds);
      expect(await post(await lost(), { transfer_execution_id: holds.transferExecutionId })).toBe(
        RESTRICT,
      );
    });

    it('counts a transfer once, late or settled, in either order', async () => {
      const transfer = randomUUID();
      expect(await post(await lost(), { transfer_execution_id: transfer })).toBe('allowed');
      const second = await sent();
      const holds = moveTo(second, 'instructed', at(1), { transferExecutionId: transfer });
      await change(second, holds);
      await expect(change(holds, moveTo(holds, 'paid', at(2)))).rejects.toThrow();
      expect(await journal(second.id)).toHaveLength(1);
    });

    it('makes a second return wait for the first, and counts it', async () => {
      const payout = await lost();
      const transfer = randomUUID();
      await post(payout, { transfer_execution_id: transfer });
      const back = (seq: number, amount: number) => ({
        kind: 'late-transfer-returned',
        seq,
        receivable_minor: -amount,
        cash_minor: amount,
        transfer_execution_id: transfer,
      });
      const second = new Client({ connectionString: payoutRunTestDatabaseUrl() });
      await second.connect();
      try {
        const pid = (await second.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!
          .pid;
        await sql.query('BEGIN');
        expect(await post(payout, back(1, 10000))).toBe('allowed');
        const waiting = post(payout, back(2, 8000), second);
        const blocked = async () =>
          (
            await owner.query<{ blocked: boolean }>(
              'SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked',
              [pid],
            )
          ).rows[0]!.blocked;
        while (!(await blocked())) await new Promise((resolve) => setTimeout(resolve, 10));
        await sql.query('COMMIT');
        // Without the wait it would not see the first one and be refused as out of turn.
        expect(await waiting).toBe('allowed');
        expect(await post(payout, back(3, 1))).toBe(RESTRICT);
      } finally {
        await second.end();
      }
    });

    it('is only added to and read, by the application role and the owner', async () => {
      const payout = await lost();
      for (const statement of [
        `UPDATE commission_payouts.payout_postings SET cash_minor = 1 WHERE payout_id = '${payout.id}'`,
        `DELETE FROM commission_payouts.payout_postings WHERE payout_id = '${payout.id}'`,
        'TRUNCATE commission_payouts.payout_postings',
      ]) {
        expect(await codeOf(sql.query(statement))).toBe(NO_PRIVILEGE);
        expect(await codeOf(owner.query(statement))).toBe(RESTRICT);
      }
    });
  });

  // --- what a payout went through ---------------------------------------------------------------

  describe('the history of a payout', () => {
    const history = (payout: Payout, of = market) =>
      value(of, () => payouts.listHistory(of, payout.id));
    const at = (minutes: number) => T0.add({ minutes });
    const step = (state: string, minutes: number, over: object = {}) => ({
      state,
      at: at(minutes),
      admin: null,
      code: null,
      ...over,
    });
    const change = (from: Payout, to: Payout) =>
      value(market, async () => {
        expect(await payouts.change(market, from, to)).toBe(true);
        return to;
      });

    it('records each state with its time, the admin who approved and why it ended', async () => {
      const admin = ids.next<'Account'>();
      const items = [item(9000n)];
      const waiting = newPayout(ids.next<'Seller'>(), items, { mode: 'MANUAL' });
      await store(waiting, items);
      const approval = approve(waiting, 9000n, admin, at(1));
      if (!approval.ok) throw new Error(approval.error.code);
      const approved = await change(waiting, approval.value);
      const sending = await change(
        approved,
        moveTo(approved, 'instructing', at(2), { instructingAt: at(2) }),
      );
      // The fence rewrites the row in the same state: that is not a step.
      const fenced = await change(sending, {
        ...sending,
        abandonedAt: at(3),
        version: sending.version + 1,
      });
      await change(fenced, moveTo(fenced, 'not-sent', at(4), { outcomeCode: 'payout-unwound' }));

      expect(await history(waiting)).toEqual([
        step('awaiting-approval', 0),
        step('approved', 1, { admin }),
        step('instructing', 2),
        step('not-sent', 4, { code: 'payout-unwound' }),
      ]);
      expect(await history(waiting, other)).toEqual([]);
      const { rows } = await sql.query(
        `SELECT version, from_state, actor_kind, backfilled
           FROM commission_payouts.payout_state_history WHERE payout_id = $1 ORDER BY version`,
        [waiting.id],
      );
      expect(rows.map((row: Record<string, unknown>) => Object.values(row))).toEqual([
        [1, null, 'system', false],
        [2, 'awaiting-approval', 'admin', false],
        [3, 'approved', 'system', false],
        [5, 'instructing', 'system', false],
      ]);
      const fencedOf = (of = market) =>
        value(of, () => payouts.listFenced(of, waiting.sellerId, 100));
      const lost = { id: waiting.id, slotAt: waiting.slotAt, endedAt: at(4) };
      expect(await fencedOf()).toEqual([{ ...lost, postedAt: null }]);
      expect(await fencedOf(other)).toEqual([]);
      const ended = (await value(market, () => payouts.find(market, waiting.id)))!;
      await value(market, () => payouts.postLateTransfer(market, ended, randomUUID(), at(9)));
      expect(await fencedOf()).toEqual([{ ...lost, postedAt: at(9) }]);
    });

    it('is written by the database only: the application cannot add, change or remove a step', async () => {
      const items = [item(9000n)];
      const payout = newPayout(ids.next<'Seller'>(), items);
      await store(payout, items);
      const insert = `INSERT INTO commission_payouts.payout_state_history
          (market_id, payout_id, version, tenant_id, seller_id, currency, to_state, actor_kind, occurred_at)
        VALUES ('${market.marketId}', '${payout.id}', 9, 'default', '${payout.sellerId}', '${currency}', 'paid', 'system', now())`;
      expect(await codeOf(sql.query(insert))).toBe(NO_PRIVILEGE);
      for (const statement of [
        `UPDATE commission_payouts.payout_state_history SET code = NULL WHERE payout_id = '${payout.id}'`,
        `DELETE FROM commission_payouts.payout_state_history WHERE payout_id = '${payout.id}'`,
        'TRUNCATE commission_payouts.payout_state_history',
      ]) {
        expect(await codeOf(sql.query(statement))).toBe(NO_PRIVILEGE);
        expect(await codeOf(owner.query(statement))).toBe(RESTRICT);
      }
      expect(await history(payout)).toHaveLength(1);
    });
  });

  // --- the repository ---------------------------------------------------------------------------

  describe('the payout repository', () => {
    it('stores a payout with its items, finds it by id, seller and transfer, and only in its Market', async () => {
      const sellerId = ids.next<'Seller'>();
      const items = [item(7000n), item(8000n)];
      const payout = newPayout(sellerId, items, { netted: 1000n });
      await store(payout, items);

      const read = await value(market, () => payouts.findWithItems(market, payout.id));
      expect(read?.payout).toEqual(payout);
      expect(read?.items.map((i) => i.amount).sort()).toEqual([7000n, 8000n]);
      expect(await value(market, () => payouts.findLive(market, sellerId))).toEqual(payout);
      expect(await value(other, () => payouts.find(other, payout.id))).toBeNull();
      expect(await value(other, () => payouts.findLive(other, sellerId))).toBeNull();

      const sent = moveTo(payout, 'instructed', T0.add({ minutes: 1 }), {
        transferExecutionId: randomUUID(),
      });
      expect(await value(market, () => payouts.change(market, payout, sent))).toBe(true);
      expect(
        await value(market, () =>
          payouts.findByTransferExecution(market, sent.transferExecutionId!),
        ),
      ).toEqual(sent);
      expect(
        await value(other, () => payouts.findByTransferExecution(other, sent.transferExecutionId!)),
      ).toBeNull();
      // instructed is not live: the seller may have the next one.
      expect(await value(market, () => payouts.findLive(market, sellerId))).toBeNull();
    });

    it('changes a payout only from the state and version it was read at', async () => {
      const sellerId = ids.next<'Seller'>();
      const items = [item(9000n)];
      const payout = newPayout(sellerId, items, { mode: 'MANUAL' });
      await store(payout, items);
      const approved = approve(payout, 9000n, ids.next<'Account'>(), T0.add({ minutes: 1 }));
      if (!approved.ok) throw new Error('approve refused');
      expect(await value(market, () => payouts.change(market, payout, approved.value))).toBe(true);
      // The same change again, from the old read: lost.
      expect(await value(market, () => payouts.change(market, payout, approved.value))).toBe(false);
      expect(await value(other, () => payouts.change(other, payout, approved.value))).toBe(false);
      const stored = await value(market, () => payouts.find(market, payout.id));
      expect(stored).toMatchObject({
        state: 'approved',
        version: 2,
        approval: { approvedTransfer: 9000n },
      });
    });

    it('reports what a seller was paid, what is taken and whether it has been paid before', async () => {
      const sellerId = ids.next<'Seller'>();
      const first = [item(10000n)];
      const paid = newPayout(sellerId, first, { netted: 2000n });
      await store(paid, first);
      expect((await value(market, () => payouts.position(market, sellerId))).hasPaid).toBe(false);
      const instructed = moveTo(paid, 'instructed', T0.add({ minutes: 1 }), {
        transferExecutionId: randomUUID(),
      });
      await value(market, () => payouts.change(market, paid, instructed));
      const done = moveTo(instructed, 'paid', T0.add({ minutes: 2 }));
      await value(market, () => payouts.change(market, instructed, done));

      const second = [item(6000n)];
      const waiting = newPayout(sellerId, second, { mode: 'MANUAL' });
      await store(waiting, second);

      const position = await value(market, () => payouts.position(market, sellerId));
      expect(position.hasPaid).toBe(true);
      expect(position.nettedTotal).toBe(2000n);
      expect(position.itemAmounts.get(first[0]!.sellerOrderId)).toBe(10000n);
      expect(position.takenAmounts.get(first[0]!.sellerOrderId)).toBe(10000n);
      // A waiting payout holds its items but has taken nothing.
      expect(position.itemAmounts.get(second[0]!.sellerOrderId)).toBe(6000n);
      expect(position.takenAmounts.has(second[0]!.sellerOrderId)).toBe(false);
      // Made after an instant: the paid one alone, not the waiting one.
      const since = (at: Temporal.Instant, of = market) =>
        value(of, () => payouts.countedSince(of, sellerId, at));
      expect(await since(paid.createdAt.subtract({ minutes: 1 }))).toEqual([
        { netted: 2000n, transfer: 8000n },
      ]);
      expect(await since(paid.createdAt)).toEqual([]);
      expect(await since(paid.createdAt.subtract({ minutes: 1 }), other)).toEqual([]);
      const otherPosition = await value(other, () => payouts.position(other, sellerId));
      expect(otherPosition.itemAmounts.size).toBe(0);
    });

    it('frees the items of a payout that ends without paying, so a new payout can take them', async () => {
      const sellerId = ids.next<'Seller'>();
      const items = [item(9000n)];
      const payout = newPayout(sellerId, items);
      await store(payout, items);
      expect((await value(market, () => payouts.position(market, sellerId))).itemAmounts.size).toBe(
        1,
      );
      const refused = moveTo(payout, 'not-sent', T0.add({ minutes: 1 }), {
        outcomeCode: 'payments.transfer.account-not-ready',
      });
      await value(market, () => payouts.change(market, payout, refused));
      const freed = await sql.query<{ freed_at: Date | null }>(
        `SELECT freed_at FROM commission_payouts.payout_items WHERE payout_id = $1`,
        [payout.id],
      );
      expect(freed.rows[0]!.freed_at).not.toBeNull();
      expect((await value(market, () => payouts.position(market, sellerId))).itemAmounts.size).toBe(
        0,
      );
      const next = newPayout(sellerId, items);
      await store(next, items);
      expect((await value(market, () => payouts.findLive(market, sellerId)))?.id).toBe(next.id);
    });

    it('lists newest first with a cursor, by state, per seller without the hidden states', async () => {
      const sellerId = ids.next<'Seller'>();
      const created: Payout[] = [];
      for (let n = 0; n < 4; n += 1) {
        const items = [item(8000n)];
        const payout = {
          ...newPayout(sellerId, items),
          createdAt: T0.add({ minutes: n }),
          stateChangedAt: T0.add({ minutes: n }),
        };
        await store(payout, items);
        // One live payout per seller: end each one before the next.
        const ended =
          n === 3
            ? payout
            : moveTo(payout, 'not-sent', T0.add({ minutes: n, seconds: 30 }), {
                outcomeCode: 'voided.hold',
              });
        if (n !== 3) await value(market, () => payouts.change(market, payout, ended));
        created.push(ended);
      }
      const page1 = await value(market, () =>
        payouts.listForSeller(market, sellerId, [], { limit: 3, after: null }),
      );
      expect(page1.map((p) => p.id)).toEqual(
        [created[3]!, created[2]!, created[1]!].map((p) => p.id),
      );
      const last = page1[2]!;
      const page2 = await value(market, () =>
        payouts.listForSeller(market, sellerId, [], {
          limit: 3,
          after: { createdAt: last.createdAt, id: last.id },
        }),
      );
      expect(page2.map((p) => p.id)).toEqual([created[0]!.id]);
      const visible = await value(market, () =>
        payouts.listForSeller(market, sellerId, ['not-sent'], { limit: 10, after: null }),
      );
      expect(visible.map((p) => p.state)).toEqual(['instructing']);
      const byState = await value(market, () =>
        payouts.list(market, { state: 'instructing' }, { limit: 500, after: null }),
      );
      expect(byState.every((p) => p.state === 'instructing')).toBe(true);
      expect(byState.map((p) => p.id)).toContain(created[3]!.id);
      expect(
        await value(other, () =>
          payouts.listForSeller(other, sellerId, [], { limit: 10, after: null }),
        ),
      ).toEqual([]);
    });

    it('adds up what went to payments since an instant, and lists the open payouts oldest change first', async () => {
      const since = T0.add({ hours: 100 });
      const sellerId = ids.next<'Seller'>();
      const items = [item(9000n)];
      const payout = {
        ...newPayout(sellerId, items),
        createdAt: since,
        stateChangedAt: since,
        instructingAt: since,
      };
      await store(payout, items);
      const before = await value(market, () => payouts.sumTransferredSince(market, since));
      const otherBefore = await value(other, () => payouts.sumTransferredSince(other, since));
      const sent = moveTo(payout, 'instructed', since.add({ minutes: 1 }), {
        transferExecutionId: randomUUID(),
      });
      await value(market, () => payouts.change(market, payout, sent));
      expect(await value(market, () => payouts.sumTransferredSince(market, since))).toBe(
        before + 9000n,
      );
      expect(await value(other, () => payouts.sumTransferredSince(other, since))).toBe(otherBefore);
      const open = await value(market, () => payouts.listByState(market, ['instructed'], 500));
      expect(open.map((p) => p.id)).toContain(payout.id);
      const sorted = [...open].sort(
        (a, b) => a.stateChangedAt.epochMilliseconds - b.stateChangedAt.epochMilliseconds,
      );
      expect(open.map((p) => p.id)).toEqual(sorted.map((p) => p.id));
    });
  });

  // --- constraints, triggers and grants ---------------------------------------------------------

  describe('the table rules', () => {
    interface Row {
      id: string;
      seller_id: string;
      gross: bigint;
      netted: bigint;
      transfer: bigint;
      approval_mode: string;
      approval_reason: string | null;
      minimum: bigint;
      state: string;
      approved_by: string | null;
      approved_at: Date | null;
      approved_transfer: bigint | null;
      transfer_execution_id: string | null;
      outcome_code: string | null;
      instructing_at: Date | null;
      abandoned_at: Date | null;
      item: bigint;
    }
    const row = (overrides: Partial<Row> = {}): Row => ({
      id: randomUUID(),
      seller_id: randomUUID(),
      gross: 10000n,
      netted: 0n,
      transfer: 10000n,
      approval_mode: 'AUTO',
      approval_reason: null,
      minimum: fixture.minimum,
      state: 'instructing',
      approved_by: null,
      approved_at: null,
      approved_transfer: null,
      transfer_execution_id: null,
      outcome_code: null,
      instructing_at: new Date(T0.epochMilliseconds),
      abandoned_at: null,
      item: overrides.gross ?? 10000n,
      ...overrides,
    });
    /** A payout and one item in one transaction, as the repository writes them. */
    async function insertRaw(
      r: Row,
      marketId: string = code,
      guarded: boolean = true,
    ): Promise<void> {
      const db = guarded ? sql : owner;
      await db.query('BEGIN');
      try {
        // The CHECKs and unique indexes are tested on rows the insert guard would refuse first
        // (a payout born paid, say): the owner switches the guard off for that transaction only.
        if (!guarded) {
          await db.query(
            'ALTER TABLE commission_payouts.payouts DISABLE TRIGGER payouts_guard_insert',
          );
        }
        await db.query(
          `INSERT INTO commission_payouts.payouts
             (id, market_id, tenant_id, seller_id, currency, gross_minor, netted_minor, transfer_minor,
              approval_mode, approval_reason, minimum_minor, slot_at, state, approved_by, approved_at,
              approved_transfer_minor, transfer_execution_id, outcome_code, instructing_at, abandoned_at,
              created_at, state_changed_at, version)
           VALUES ($1, $2, 'platform', $3, $4, $5, $6, $7, $8, $9, $10, now(), $11, $12, $13, $14, $15,
                   $16, $17, $18, now(), now(), 1)`,
          [
            r.id,
            marketId,
            r.seller_id,
            currency,
            r.gross,
            r.netted,
            r.transfer,
            r.approval_mode,
            r.approval_reason,
            r.minimum,
            r.state,
            r.approved_by,
            r.approved_at,
            r.approved_transfer,
            r.transfer_execution_id,
            r.outcome_code,
            r.instructing_at,
            r.abandoned_at,
          ],
        );
        if (r.item > 0n) {
          await db.query(
            `INSERT INTO commission_payouts.payout_items
               (market_id, payout_id, seller_order_id, tenant_id, seller_id, currency, amount_minor)
             VALUES ($1, $2, $3, 'platform', $4, $5, $6)`,
            [marketId, r.id, randomUUID(), r.seller_id, currency, r.item],
          );
        }
        if (!guarded) {
          // The deferred sum check runs now, so the table has no pending trigger events to alter.
          await db.query('SET CONSTRAINTS ALL IMMEDIATE');
          await db.query(
            'ALTER TABLE commission_payouts.payouts ENABLE TRIGGER payouts_guard_insert',
          );
        }
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      }
    }
    const update = (id: string, set: string, params: unknown[] = []) =>
      sql.query(`UPDATE commission_payouts.payouts SET ${set} WHERE id = $1`, [id, ...params]);
    const move = (id: string, state: string, extra = '') =>
      update(id, `state = $2, state_changed_at = now(), version = version + 1${extra}`, [state]);

    it.each([
      ['an unknown state', { state: 'paused' }],
      ['a transfer that is not the gross less the netted', { transfer: 9000n }],
      [
        'a transfer under the minimum that is not fully netted',
        {
          gross: 1000n,
          transfer: 1000n,
        },
      ],
      ['a gross of zero', { gross: 0n, transfer: 0n, item: 0n }],
      ['money owed that the transfer leaves out', { netted: -1000n, transfer: 10000n }],
      ['a gross under zero', { gross: -1000n, netted: -11000n, transfer: 10000n, item: 0n }],
      ['a MANUAL payout with no reason', { approval_mode: 'MANUAL', state: 'awaiting-approval' }],
      ['an AUTO payout that waits for approval', { state: 'awaiting-approval' }],
      ['a netted payout that is not settled by netting', { netted: 10000n, transfer: 0n }],
      ['an instructed payout with no transfer id', { state: 'instructed' }],
      ['an instructing payout with no instant', { instructing_at: null }],
      ['a voided payout with no outcome code', { state: 'voided' }],
      ['an outcome code that is free text', { state: 'voided', outcome_code: 'Because I said so' }],
    ] as const)('refuses %s', async (_label, overrides) => {
      expect(await codeOf(insertRaw(row(overrides as Partial<Row>), code, false))).toBe(CHECK);
    });

    it('binds the approval to the amount: 5,999 for 6,000 is refused, the exact amount is kept', async () => {
      const approval = {
        approval_mode: 'MANUAL',
        approval_reason: 'terms',
        state: 'approved',
        gross: 6000n,
        transfer: 6000n,
        approved_by: randomUUID(),
        approved_at: new Date(T0.epochMilliseconds),
      };
      expect(
        await codeOf(insertRaw(row({ ...approval, approved_transfer: 5999n }), code, false)),
      ).toBe(CHECK);
      expect(
        await codeOf(insertRaw(row({ ...approval, approved_transfer: null }), code, false)),
      ).toBe(CHECK);
      expect(
        await codeOf(insertRaw(row({ ...approval, approved_transfer: 6000n }), code, false)),
      ).toBe('allowed');
      // An approved payout without an approver is refused too.
      expect(
        await codeOf(
          insertRaw(
            row({ ...approval, approved_by: null, approved_at: null, approved_transfer: null }),
            code,
            false,
          ),
        ),
      ).toBe(CHECK);
    });

    it('has one live payout per seller, and any number once they have ended', async () => {
      const sellerId = randomUUID();
      const first = row({ seller_id: sellerId });
      await insertRaw(first);
      expect(await codeOf(insertRaw(row({ seller_id: sellerId })))).toBe(UNIQUE);
      expect(await codeOf(insertRaw(row({ seller_id: randomUUID() })))).toBe('allowed');
      await move(first.id, 'not-sent', `, outcome_code = 'voided.hold'`);
      expect(await codeOf(insertRaw(row({ seller_id: sellerId })))).toBe('allowed');
    });

    it('keeps a payout and its items together: the gross is the sum of the items', async () => {
      expect(await codeOf(insertRaw(row({ item: 9000n })))).toBe(CHECK);
      expect(await codeOf(insertRaw(row({ item: 0n })))).toBe(CHECK);
      expect(await codeOf(insertRaw(row({ item: 10000n })))).toBe('allowed');
    });

    it("stores payments' transfer id once per Market", async () => {
      const transfer = randomUUID();
      const sent = { state: 'instructed', transfer_execution_id: transfer } as const;
      await insertRaw(row(sent), code, false);
      expect(await codeOf(insertRaw(row(sent), code, false))).toBe(UNIQUE);
      // The other Market may hold the same id (it is a different Market's transfer).
      expect(await codeOf(insertRaw(row(sent), otherMarketOf(code), false))).toBe('allowed');
    });

    it('allows the transitions of the state machine and no others', async () => {
      const path = async (states: readonly string[], extra: Partial<Row> = {}) => {
        const r = row(extra);
        await insertRaw(r);
        for (const state of states) {
          const set =
            state === 'instructed'
              ? `, transfer_execution_id = '${randomUUID()}'`
              : state === 'not-sent'
                ? `, outcome_code = 'transfer-refused'`
                : state === 'failed'
                  ? `, outcome_code = 'transfer-failed'`
                  : '';
          await move(r.id, state, set);
        }
        return r;
      };
      await path(['instructed', 'paid']);
      await path(['instructed', 'failed']);
      await path(['not-sent']);

      const waiting = row({
        approval_mode: 'MANUAL',
        approval_reason: 'first-payout',
        state: 'awaiting-approval',
      });
      await insertRaw(waiting);
      expect(await codeOf(move(waiting.id, 'instructing'))).toBe(RESTRICT);
      expect(await codeOf(move(waiting.id, 'paid'))).toBe(RESTRICT);
      expect(
        await codeOf(
          update(
            waiting.id,
            `state = 'approved', approved_by = $2, approved_at = now(),
             approved_transfer_minor = transfer_minor, state_changed_at = now(), version = version + 1`,
            [randomUUID()],
          ),
        ),
      ).toBe('allowed');
      expect(await codeOf(move(waiting.id, 'instructing'))).toBe('allowed');
      // Backwards, and sideways, are refused.
      expect(await codeOf(move(waiting.id, 'approved'))).toBe(RESTRICT);
      expect(await codeOf(move(waiting.id, 'paid'))).toBe(RESTRICT);
    });

    it('never changes a payout in a final state, nor the money, nor an approval or transfer id once written', async () => {
      const r = row();
      await insertRaw(r);
      await move(r.id, 'instructed', `, transfer_execution_id = '${randomUUID()}'`);
      expect(await codeOf(update(r.id, `transfer_execution_id = $2`, [randomUUID()]))).toBe(
        RESTRICT,
      );
      await move(r.id, 'paid');
      expect(await codeOf(update(r.id, `outcome_code = 'late'`))).toBe(RESTRICT);
      expect(await codeOf(move(r.id, 'failed'))).toBe(RESTRICT);

      const live = row();
      await insertRaw(live);
      // A change of state raises the version.
      expect(
        await codeOf(
          update(live.id, `state = 'instructed', transfer_execution_id = $2`, [randomUUID()]),
        ),
      ).toBe(RESTRICT);
      // The money and the seller are not granted to the application role at all.
      expect(await codeOf(update(live.id, `gross_minor = 1`))).toBe(NO_PRIVILEGE);
      expect(await codeOf(update(live.id, `seller_id = $2`, [randomUUID()]))).toBe(NO_PRIVILEGE);
      expect(await codeOf(update(live.id, `transfer_minor = 1`))).toBe(NO_PRIVILEGE);
      // The owner's own change of the money is still caught by the guard trigger.
      expect(
        await codeOf(
          owner.query(`UPDATE commission_payouts.payouts SET gross_minor = 1 WHERE id = $1`, [
            live.id,
          ]),
        ),
      ).toBe(RESTRICT);
    });

    it('lets a payout be born only in a state with nothing earned yet', async () => {
      const approver = { approved_by: randomUUID(), approved_at: new Date(T0.epochMilliseconds) };
      const approved = {
        approval_mode: 'MANUAL',
        approval_reason: 'terms',
        state: 'approved',
        approved_transfer: 10000n,
        ...approver,
      } as const;
      for (const overrides of [
        approved,
        { state: 'instructed', transfer_execution_id: randomUUID() },
        { state: 'paid', transfer_execution_id: randomUUID() },
        { state: 'failed', outcome_code: 'transfer-failed', transfer_execution_id: randomUUID() },
        { state: 'not-sent', outcome_code: 'transfer-refused' },
        { state: 'voided', outcome_code: 'voided.hold' },
      ] as readonly Partial<Row>[]) {
        expect(await codeOf(insertRaw(row(overrides)))).toBe(RESTRICT);
      }
      // An initial state that already carries an approval, a transfer id, an outcome or a fence.
      for (const overrides of [
        { ...approved, state: 'awaiting-approval' },
        { transfer_execution_id: randomUUID() },
        { outcome_code: 'voided.hold' },
        { abandoned_at: new Date(T0.epochMilliseconds) },
      ] as readonly Partial<Row>[]) {
        expect(await codeOf(insertRaw(row(overrides)))).toBe(RESTRICT);
      }
      // The four states the run creates payouts in.
      expect(await codeOf(insertRaw(row({ state: 'instructing' })))).toBe('allowed');
      expect(
        await codeOf(
          insertRaw(
            row({
              approval_mode: 'MANUAL',
              approval_reason: 'terms',
              state: 'awaiting-approval',
              instructing_at: null,
            }),
          ),
        ),
      ).toBe('allowed');
      expect(
        await codeOf(
          insertRaw(
            row({
              state: 'settled-by-netting',
              netted: 10000n,
              transfer: 0n,
              instructing_at: null,
            }),
          ),
        ),
      ).toBe('allowed');
      expect(await codeOf(insertRaw(row({ state: 'pending', instructing_at: null })))).toBe(
        'allowed',
      );
    });

    it('writes instructing_at once, on entering instructing, and abandoned_at once, while instructing', async () => {
      const waiting = row({
        approval_mode: 'MANUAL',
        approval_reason: 'terms',
        state: 'awaiting-approval',
        instructing_at: null,
      });
      await insertRaw(waiting);
      // Not outside the move into instructing.
      expect(await codeOf(update(waiting.id, `instructing_at = now()`))).toBe(RESTRICT);
      await update(
        waiting.id,
        `state = 'approved', approved_by = $2, approved_at = now(),
         approved_transfer_minor = transfer_minor, state_changed_at = now(), version = version + 1`,
        [randomUUID()],
      );
      expect(await codeOf(update(waiting.id, `instructing_at = now()`))).toBe(RESTRICT);
      // No fence before the payout is instructing.
      expect(await codeOf(update(waiting.id, `abandoned_at = now()`))).toBe(RESTRICT);
      expect(await codeOf(move(waiting.id, 'instructing', `, instructing_at = now()`))).toBe(
        'allowed',
      );

      // Neither moves again: not later, not earlier, not back to empty.
      for (const set of [
        `instructing_at = now() + interval '1 hour'`,
        `instructing_at = now() - interval '1 hour'`,
        `instructing_at = NULL`,
      ]) {
        expect(await codeOf(update(waiting.id, set))).toBe(RESTRICT);
      }
      expect(await codeOf(update(waiting.id, `abandoned_at = now()`))).toBe('allowed');
      for (const set of [
        `abandoned_at = now() + interval '1 hour'`,
        `abandoned_at = now() - interval '1 hour'`,
        `abandoned_at = NULL`,
      ]) {
        expect(await codeOf(update(waiting.id, set))).toBe(RESTRICT);
      }
      // The move on keeps both as they were.
      expect(await codeOf(move(waiting.id, 'not-sent', `, outcome_code = 'payout-unwound'`))).toBe(
        'allowed',
      );
    });

    it('writes the transfer id only with the move from instructing to instructed', async () => {
      const r = row();
      await insertRaw(r);
      expect(await codeOf(update(r.id, `transfer_execution_id = $2`, [randomUUID()]))).toBe(
        RESTRICT,
      );
      expect(
        await codeOf(move(r.id, 'not-sent', `, transfer_execution_id = '${randomUUID()}'`)),
      ).toBe(RESTRICT);
      expect(
        await codeOf(move(r.id, 'instructed', `, transfer_execution_id = '${randomUUID()}'`)),
      ).toBe('allowed');
    });

    it('accepts business-id-recheck as the reason a cursor shows', async () => {
      const sellerId = randomUUID();
      await sql.query(
        `INSERT INTO commission_payouts.payout_schedule_cursors
           (market_id, seller_id, tenant_id, last_slot_at, next_slot_at, block_reason, updated_at, version)
         VALUES ($1, $2, 'platform', $3, '2999-01-01T00:00:00Z', 'business-id-recheck', $3, 1)`,
        [code, sellerId, new Date(T0.epochMilliseconds)],
      );
      expect(
        await codeOf(
          sql.query(
            `UPDATE commission_payouts.payout_schedule_cursors SET block_reason = 'whatever'
              WHERE market_id = $1 AND seller_id = $2`,
            [code, sellerId],
          ),
        ),
      ).toBe(CHECK);
    });

    it('refuses every delete and truncate, for the application role and the owner', async () => {
      const r = row();
      await insertRaw(r);
      expect(
        await codeOf(sql.query(`DELETE FROM commission_payouts.payouts WHERE id = $1`, [r.id])),
      ).toBe(NO_PRIVILEGE);
      expect(await codeOf(sql.query(`TRUNCATE commission_payouts.payouts`))).toBe(NO_PRIVILEGE);
      expect(
        await codeOf(owner.query(`DELETE FROM commission_payouts.payouts WHERE id = $1`, [r.id])),
      ).toBe(RESTRICT);
      expect(await codeOf(owner.query(`TRUNCATE commission_payouts.payouts CASCADE`))).toBe(
        RESTRICT,
      );
      expect(await codeOf(owner.query(`DELETE FROM commission_payouts.payout_items`))).toBe(
        RESTRICT,
      );
    });

    it('lets an item change only by its release, and once', async () => {
      const r = row();
      await insertRaw(r);
      expect(
        await codeOf(
          sql.query(
            `UPDATE commission_payouts.payout_items SET amount_minor = 1 WHERE payout_id = $1`,
            [r.id],
          ),
        ),
      ).toBe(NO_PRIVILEGE);
      expect(
        await codeOf(
          sql.query(`DELETE FROM commission_payouts.payout_items WHERE payout_id = $1`, [r.id]),
        ),
      ).toBe(NO_PRIVILEGE);
      expect(
        await codeOf(
          sql.query(
            `UPDATE commission_payouts.payout_items SET freed_at = NULL WHERE payout_id = $1`,
            [r.id],
          ),
        ),
      ).toBe(RESTRICT);
      expect(
        await codeOf(
          sql.query(
            `UPDATE commission_payouts.payout_items SET freed_at = now() WHERE payout_id = $1`,
            [r.id],
          ),
        ),
      ).toBe('allowed');
      expect(
        await codeOf(
          sql.query(
            `UPDATE commission_payouts.payout_items SET freed_at = now() WHERE payout_id = $1`,
            [r.id],
          ),
        ),
      ).toBe(RESTRICT);
    });

    it('allows one unfreed item per seller order across payouts', async () => {
      const sellerId = randomUUID();
      const sellerOrderId = randomUUID();
      const first = row({ seller_id: sellerId, item: 0n });
      const make = async (r: Row) => {
        await sql.query('BEGIN');
        try {
          await sql.query(
            `INSERT INTO commission_payouts.payouts (id, market_id, tenant_id, seller_id, currency, gross_minor,
               netted_minor, transfer_minor, approval_mode, minimum_minor, slot_at, state, instructing_at,
               created_at, state_changed_at, version)
             VALUES ($1, $2, 'platform', $3, $4, 10000, 0, 10000, 'AUTO', $5, now(), $6, now(), now(), now(), 1)`,
            [r.id, code, sellerId, currency, fixture.minimum, r.state],
          );
          await sql.query(
            `INSERT INTO commission_payouts.payout_items (market_id, payout_id, seller_order_id, tenant_id,
               seller_id, currency, amount_minor) VALUES ($1, $2, $3, 'platform', $4, $5, 10000)`,
            [code, r.id, sellerOrderId, sellerId, currency],
          );
          await sql.query('COMMIT');
        } catch (error) {
          await sql.query('ROLLBACK');
          throw error;
        }
      };
      await make(first);
      // A second payout of the same seller order while the first still holds it.
      await move(first.id, 'instructed', `, transfer_execution_id = '${randomUUID()}'`);
      expect(await codeOf(make(row({ state: 'instructing' })))).toBe(UNIQUE);
      await move(first.id, 'failed', `, outcome_code = 'transfer-failed'`);
      expect(await codeOf(make(row({ state: 'instructing' })))).toBe('allowed');
    });

    it('has the index of active holds by seller order that the payout run reads', async () => {
      const found = await sql.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes
          WHERE schemaname = 'commission_payouts' AND indexname = 'payout_holds_active_seller_order_idx'`,
      );
      expect(found.rows).toHaveLength(1);
      expect(found.rows[0]!.indexdef).toContain('released_at IS NULL');
    });
  });

  // --- the cursors ------------------------------------------------------------------------------

  describe('the schedule cursors', () => {
    it('creates one cursor per seller, locks it by a version bump and moves it only forward', async () => {
      const sellerId = ids.next<'Seller'>();
      await value(market, () => cursors.ensure(market, sellerId, T0));
      await value(market, () => cursors.ensure(market, sellerId, T0.add({ hours: 5 })));
      const made = await value(market, () => cursors.find(market, sellerId));
      expect(made).toMatchObject({ version: 1, nextSlotAt: null, blockReason: null });
      expect(made?.lastSlotAt.toString()).toBe(T0.toString());
      expect(await value(other, () => cursors.find(other, sellerId))).toBeNull();
      expect(await value(other, () => cursors.lock(other, sellerId))).toBeNull();

      const locked = await value(market, () => cursors.lock(market, sellerId));
      expect(locked?.version).toBe(2);
      const later = T0.add({ hours: 7 });
      await value(market, () =>
        cursors.save(
          market,
          sellerId,
          {
            lastSlotAt: later,
            nextSlotAt: later.add({ hours: 24 }),
            zone: fixture.zone,
            blockReason: 'below-minimum',
            evaluatedAt: later,
          },
          later,
        ),
      );
      const saved = await value(market, () => cursors.find(market, sellerId));
      expect(saved).toMatchObject({ zone: fixture.zone, blockReason: 'below-minimum' });
      expect(saved?.lastSlotAt.toString()).toBe(later.toString());
      // Backwards is refused by the trigger.
      const backwards = db.unitOfWork.run(market, async () => {
        await cursors.save(
          market,
          sellerId,
          { lastSlotAt: T0, nextSlotAt: null, zone: null, blockReason: null, evaluatedAt: later },
          later,
        );
        return ok(undefined);
      });
      await expect(backwards).rejects.toThrow();
      const unchanged = await value(market, () => cursors.find(market, sellerId));
      expect(unchanged?.lastSlotAt.toString()).toBe(later.toString());
    });

    it('lists the sellers that are due, and works the next slot out again after a terms change', async () => {
      const due = ids.next<'Seller'>();
      const notYet = ids.next<'Seller'>();
      const now = T0.add({ hours: 9600 });
      await value(market, () => cursors.ensure(market, due, T0));
      await value(market, () => cursors.ensure(market, notYet, T0));
      const save = (sellerId: Id<'Seller'>, nextSlotAt: Temporal.Instant | null) =>
        value(market, () =>
          cursors.save(
            market,
            sellerId,
            { lastSlotAt: T0, nextSlotAt, zone: fixture.zone, blockReason: null, evaluatedAt: now },
            now,
          ),
        );
      await save(due, now.subtract({ minutes: 1 }));
      await save(notYet, now.add({ hours: 1 }));
      const listed = await value(market, () =>
        cursors.listDue(market, now, now.subtract({ hours: 1 }), 500),
      );
      expect(listed.map((c) => c.sellerId)).toContain(due);
      expect(listed.map((c) => c.sellerId)).not.toContain(notYet);
      expect(
        await value(other, () => cursors.listDue(other, now, now.subtract({ hours: 1 }), 500)),
      ).not.toContainEqual(expect.objectContaining({ sellerId: due }));
      // New payout days start now: nobody is looked at later than that, and the lock of the cursor moved.
      const seen = await value(market, () => cursors.find(market, notYet));
      await value(market, () => cursors.lookAgainAt(market, notYet, now, now));
      const again = await value(market, () => cursors.find(market, notYet));
      expect(again).toMatchObject({ nextSlotAt: now, version: seen!.version + 1 });
      // A later start leaves an earlier slot as it is.
      await value(market, () => cursors.lookAgainAt(market, notYet, now.add({ hours: 1 }), now));
      expect(await value(market, () => cursors.find(market, notYet))).toMatchObject({
        nextSlotAt: now,
      });
      await value(market, () => cursors.ensure(market, ids.next<'Seller'>(), T0));
      // The one whose slot is not known comes last, also when there is little room.
      const after = await value(market, () =>
        cursors.listDue(market, now, now.subtract({ hours: 1 }), 500),
      );
      const known = after.map(({ nextSlotAt }) => nextSlotAt !== null);
      expect(known.lastIndexOf(true)).toBeLessThan(known.indexOf(false));
      const [first] = await value(market, () =>
        cursors.listDue(market, now, now.subtract({ hours: 1 }), 1),
      );
      expect(first!.nextSlotAt).not.toBeNull();
      expect(
        (
          await value(market, () => cursors.listDue(market, now, now.subtract({ hours: 1 }), 500))
        ).map((c) => c.sellerId),
      ).toContain(notYet);
    });

    it('serialises two units that lock the same seller', async () => {
      const sellerId = ids.next<'Seller'>();
      await value(market, () => cursors.ensure(market, sellerId, T0));
      const order: string[] = [];
      const first = db.unitOfWork.run(market, async () => {
        await cursors.lock(market, sellerId);
        order.push('first-locked');
        await new Promise((resolve) => setTimeout(resolve, 300));
        order.push('first-done');
        return ok(undefined);
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const second = db.unitOfWork.run(market, async () => {
        await cursors.lock(market, sellerId);
        order.push('second-locked');
        return ok(undefined);
      });
      await Promise.all([first, second]);
      expect(order).toEqual(['first-locked', 'first-done', 'second-locked']);
    });
  });

  // --- the ledger read --------------------------------------------------------------------------

  describe('what each seller order is worth', () => {
    it('sums credits less debits in the database as the pure function does, per currency', async () => {
      const sellerId = ids.next<'Seller'>();
      const orderId = ids.next<'Order'>();
      const sellerOrderId = ids.next<'SellerOrder'>();
      const line = ids.next<'OrderLine'>();
      const entry = (
        kind: LedgerEntry['kind'],
        amount: bigint,
        extra: Partial<LedgerEntry> = {},
      ): LedgerEntry => ({
        id: ids.next<'LedgerEntry'>(),
        sellerId,
        orderId,
        sellerOrderId,
        orderLineId: kind === 'shipping' ? null : line,
        kind,
        amount: money(amount, currency),
        rateBps: null,
        baseAmount: null,
        sourceId: null,
        occurredAt: T0,
        recordedAt: T0,
        ...extra,
      });
      const entries = [
        entry('sale', 20000n),
        entry('commission', 3000n, { rateBps: 1500, baseAmount: 20000n }),
        entry('shipping', 500n),
        entry('refund-sale', 4000n, { sourceId: ids.next<'Refund'>() }),
        entry('refund-commission', 600n, {
          sourceId: ids.next<'Refund'>(),
          rateBps: 1500,
          baseAmount: 4000n,
        }),
      ];
      await value(market, () => ledger.append(market, entries));
      const read = await value(market, () => ledger.netBySellerOrder(market, sellerId, currency));
      expect(read).toEqual(pureNetBySellerOrder(entries, sellerId, currency));
      expect(read).toEqual([{ sellerOrderId, net: 20000n - 3000n + 500n - 4000n + 600n }]);
      expect(await value(market, () => ledger.netBySellerOrder(market, sellerId, 'XXX'))).toEqual(
        [],
      );
      expect(await value(other, () => ledger.netBySellerOrder(other, sellerId, currency))).toEqual(
        [],
      );
    });
  });

  describe('the tax on the commission', () => {
    it('takes it off what the seller order is worth, and a refund gives its share back', async () => {
      const sellerId = ids.next<'Seller'>();
      const sellerOrderId = ids.next<'SellerOrder'>();
      const commission: LedgerEntry = {
        id: ids.next<'LedgerEntry'>(),
        sellerId,
        orderId: ids.next<'Order'>(),
        sellerOrderId,
        orderLineId: ids.next<'OrderLine'>(),
        kind: 'commission',
        amount: money(1500n, currency),
        rateBps: 1500,
        baseAmount: 10000n,
        sourceId: null,
        occurredAt: T0,
        recordedAt: T0,
      };
      const sale: LedgerEntry = {
        ...commission,
        id: ids.next<'LedgerEntry'>(),
        kind: 'sale',
        amount: money(10000n, currency),
        rateBps: null,
        baseAmount: null,
      };
      await value(market, () => ledger.append(market, [sale, commission]));
      const net = () => value(market, () => ledger.netBySellerOrder(market, sellerId, currency));
      expect(await net()).toEqual([{ sellerOrderId, net: 8500n }]);
      const taxed: LedgerEntry = {
        ...commission,
        id: ids.next<'LedgerEntry'>(),
        kind: 'commission-tax',
        amount: money(150n, currency),
        rateBps: 1000,
        baseAmount: 1500n,
      };
      await insertCommissionTaxRows(sql, market, [taxed]);
      expect(await net()).toEqual([{ sellerOrderId, net: 8350n }]);
      const back: LedgerEntry = {
        ...taxed,
        id: ids.next<'LedgerEntry'>(),
        kind: 'refund-commission-tax',
        amount: money(30n, currency),
        baseAmount: 300n,
        sourceId: ids.next<'Refund'>(),
      };
      await insertCommissionTaxRows(sql, market, [back]);
      expect(await net()).toEqual(
        pureNetBySellerOrder([sale, commission, taxed, back], sellerId, currency),
      );
      expect(await net()).toEqual([{ sellerOrderId, net: 8380n }]);
    });
  });

  // --- the run, end to end ----------------------------------------------------------------------

  describe('the payout run on the real stores', () => {
    const clock = new FixedClock(Temporal.Instant.from(fixture.runAt));
    const system = testCallContext(market, 'system', 'cp-run-system');
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'cp-run-admin',
    );
    let access: ScriptedAccess;
    let payments: ScriptedPayments;
    let audit: RecordingAudit;
    let stepUp: AllowingStepUp;
    let security: RecordingSecurityEvents;
    let deps: PayoutDependencies;

    beforeEach(() => {
      clock.set(Temporal.Instant.from(fixture.runAt));
      access = new ScriptedAccess();
      payments = new ScriptedPayments();
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: randomUUID() };
      audit = new RecordingAudit();
      stepUp = new AllowingStepUp();
      security = new RecordingSecurityEvents();
      deps = {
        unitOfWork: db.unitOfWork,
        payouts,
        cursors,
        funding: new PrismaPayoutFundingRepository(db.service),
        ledger,
        documents: new PrismaCommissionDocumentRepository(db.service),
        anchors,
        holds,
        terms: new PayoutTermsResolver(
          new ConfigPayoutTermsPolicy(markets),
          new PrismaMarketCommissionRepository(db.service),
          sellerSettings,
        ),
        policy: new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
        payoutPolicy: new FixedPayoutPolicy(
          { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' },
          { AU: 'AUD', ZZ: 'JPY' },
        ),
        access,
        prerequisites: new ScriptedPrerequisites(),
        payments,
        sellerNames: new FakeSellerNames(),
        orderLabels: new FakeOrderLabels(),
        adminNames: new FakeAdminNames(),
        securityEvents: security,
        stepUp,
        audit,
        ids,
        clock,
      };
    });

    /** A seller with a delivered, eligible seller order worth `net`, in the ledger and the anchors. */
    async function seller(
      net: bigint,
      others: readonly bigint[] = [],
    ): Promise<{ sellerId: Id<'Seller'>; sellerOrderId: Id<'SellerOrder'> }> {
      const sellerId = ids.next<'Seller'>();
      const orderId = ids.next<'Order'>();
      const sellerOrderId = ids.next<'SellerOrder'>();
      const line = ids.next<'OrderLine'>();
      access.eligibleSellers.add(sellerId);
      access.zonesBySeller.set(sellerId, { zone: fixture.zone, provisional: false });
      payments.ready.add(sellerId);
      await value(market, async () => {
        await cursors.ensure(market, sellerId, T0);
        await ledger.append(market, [
          {
            id: ids.next<'LedgerEntry'>(),
            sellerId,
            orderId,
            sellerOrderId,
            orderLineId: line,
            kind: 'sale',
            amount: money(net, currency),
            rateBps: null,
            baseAmount: null,
            sourceId: null,
            occurredAt: T0,
            recordedAt: T0,
          },
        ]);
        await anchors.insertIfAbsent(market, {
          sellerOrderId,
          orderId,
          sellerId,
          deliveredAt: T0.subtract({ hours: 168 }),
          source: 'carrier',
          holdDaysApplied: 7,
          eligibleAt: T0,
          recordedAt: T0,
        });
      });
      for (const [index, more] of others.entries()) await alsoOwed(sellerId, more, index + 1);
      return { sellerId, sellerOrderId };
    }
    /** One more delivered seller order of this seller, paid after the ones of an earlier hour. */
    async function alsoOwed(sellerId: Id<'Seller'>, net: bigint, hour = 1): Promise<void> {
      const orderId = ids.next<'Order'>();
      const sellerOrderId = ids.next<'SellerOrder'>();
      await value(market, async () => {
        await ledger.append(market, [
          {
            id: ids.next<'LedgerEntry'>(),
            sellerId,
            orderId,
            sellerOrderId,
            orderLineId: ids.next<'OrderLine'>(),
            kind: 'sale',
            amount: money(net, currency),
            rateBps: null,
            baseAmount: null,
            sourceId: null,
            occurredAt: T0,
            recordedAt: T0,
          },
        ]);
        await anchors.insertIfAbsent(market, {
          sellerOrderId,
          orderId,
          sellerId,
          deliveredAt: T0.subtract({ hours: 168 - hour }),
          source: 'carrier',
          holdDaysApplied: 7,
          eligibleAt: T0.add({ hours: hour }),
          recordedAt: T0,
        });
      });
    }
    const liveOf = (sellerId: Id<'Seller'>) =>
      value(market, () => payouts.listForSeller(market, sellerId, [], { limit: 10, after: null }));

    it('creates the first payout of a seller for approval, approves it and instructs it', async () => {
      const { sellerId, sellerOrderId } = await seller(20000n);
      expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { created: 1 } });
      const [waiting] = await liveOf(sellerId);
      expect(waiting).toMatchObject({
        state: 'awaiting-approval',
        gross: 20000n,
        transfer: 20000n,
      });
      expect(
        (await value(market, () => payouts.findWithItems(market, waiting!.id)))?.items,
      ).toEqual([{ sellerOrderId, amount: 20000n }]);
      expect(payments.instructed).toEqual([]);

      const approved = await approvePayout(deps, admin, {
        payoutId: waiting!.id,
        amountMinor: '20000',
      });
      expect(approved).toMatchObject({ ok: true, value: { state: 'approved' } });
      expect(stepUp.spent).toEqual(['commission-payouts.payout.approve']);
      expect(audit.entries).toHaveLength(1);

      clock.advance(Temporal.Duration.from({ minutes: 15 }));
      expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { instructed: 1 } });
      const [sent] = await liveOf(sellerId);
      expect(sent).toMatchObject({ state: 'instructed', id: waiting!.id });
      expect(payments.instructed.map((c) => c.instructionKey)).toEqual([waiting!.id]);
      expect(sent!.transferExecutionId).not.toBeNull();

      // payments reports the transfer executed: the reconcile job marks it paid.
      payments.transfers.set(waiting!.id, {
        instructionKey: waiting!.id,
        state: 'executed',
        transferExecutionId: sent!.transferExecutionId,
        amountMinor: sent!.transfer,
        currency: sent!.currency,
      });
      expect(await reconcileInstructions(deps, system)).toMatchObject({
        ok: true,
        value: { paid: 1 },
      });
      expect((await liveOf(sellerId))[0]!.state).toBe('paid');
    });

    it('pays a seller order less the commission and the tax on it', async () => {
      const { sellerId, sellerOrderId } = await seller(20000n);
      const [sale] = await value(market, () => ledger.listSellerOrder(market, sellerOrderId));
      const commission: LedgerEntry = {
        ...sale!,
        id: ids.next<'LedgerEntry'>(),
        kind: 'commission',
        amount: money(3000n, currency),
        rateBps: 1500,
        baseAmount: 20000n,
      };
      await value(market, () => ledger.append(market, [commission]));
      await insertCommissionTaxRows(sql, market, [
        {
          ...commission,
          id: ids.next<'LedgerEntry'>(),
          kind: 'commission-tax',
          amount: money(300n, currency),
          rateBps: 1000,
          baseAmount: 3000n,
        },
      ]);
      expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { created: 1 } });
      const [waiting] = await liveOf(sellerId);
      expect(waiting).toMatchObject({ gross: 16700n, transfer: 16700n });
      expect(
        (await value(market, () => payouts.findWithItems(market, waiting!.id)))?.items,
      ).toEqual([{ sellerOrderId, amount: 16700n }]);
    });

    it('pays what an order already paid is worth more now in the next payout, once', async () => {
      const { sellerId, sellerOrderId } = await seller(20000n);
      const settle = async (payoutId: Id<'Payout'>) => {
        const sent = (await liveOf(sellerId)).find((payout) => payout.id === payoutId)!;
        expect(sent.state).toBe('instructed');
        payments.transfers.set(sent.id, {
          instructionKey: sent.id,
          state: 'executed',
          transferExecutionId: sent.transferExecutionId,
          amountMinor: sent.transfer,
          currency: sent.currency,
        });
        await reconcileInstructions(deps, system);
      };
      const payNext = async (amount: bigint) => {
        await runPayouts(deps, system);
        const waiting = (await liveOf(sellerId)).find((p) => p.state === 'awaiting-approval');
        if (waiting !== undefined) {
          await approvePayout(deps, admin, {
            payoutId: waiting.id,
            amountMinor: amount.toString(),
          });
          clock.advance(Temporal.Duration.from({ minutes: 15 }));
          payments.instructAnswer = { kind: 'accepted', transferExecutionId: randomUUID() };
          await runPayouts(deps, system);
        }
        const [newest] = await liveOf(sellerId);
        await settle(newest!.id);
        return newest!;
      };
      await payNext(20000n);

      const [sale] = await value(market, () => ledger.listSellerOrder(market, sellerOrderId));
      await value(market, () =>
        ledger.append(market, [
          {
            ...sale!,
            id: ids.next<'LedgerEntry'>(),
            orderLineId: null,
            kind: 'dispute-reinstate',
            amount: money(7000n, currency),
            sourceId: ids.next<'Refund'>(),
          },
        ]),
      );
      clock.advance(Temporal.Duration.from({ hours: 24 * 15 }));
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: randomUUID() };
      expect(await payNext(7000n)).toMatchObject({ gross: 0n, netted: -7000n, transfer: 7000n });

      // It is paid: the run after it finds nothing.
      clock.advance(Temporal.Duration.from({ hours: 24 * 15 }));
      expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { created: 0 } });
      expect((await liveOf(sellerId)).map((payout) => payout.state)).toEqual(['paid', 'paid']);
    });

    it('pays a seller above the limit in parts, one approval for all of them', async () => {
      const { sellerId } = await seller(400_000n, [300_000n, 700_000n]);
      expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { created: 1 } });
      const parts = async () =>
        [...(await liveOf(sellerId))].sort((a, b) => a.split!.partNo - b.split!.partNo);
      const [first] = await parts();
      const approveIt = () =>
        approvePayout(deps, admin, {
          payoutId: first!.id,
          amountMinor: '1400000',
          aboveLimitReason: 'order-checked',
        });
      // Two admins press at once: one approval, whichever is first.
      const answers = await Promise.all([approveIt(), approveIt()]);
      expect(answers.filter((answer) => answer.ok)).toHaveLength(1);
      expect(audit.entries).toHaveLength(1);

      for (const [index, amount] of [400_000n, 300_000n, 700_000n].entries()) {
        clock.advance(Temporal.Duration.from({ minutes: 15 }));
        payments.instructAnswer = { kind: 'accepted', transferExecutionId: randomUUID() };
        expect(await runPayouts(deps, system)).toMatchObject({
          ok: true,
          value: { instructed: 1 },
        });
        const sent = (await parts())[index]!;
        expect(sent).toMatchObject({ state: 'instructed', transfer: amount });
        payments.transfers.set(sent.id, {
          instructionKey: sent.id,
          state: 'executed',
          transferExecutionId: sent.transferExecutionId,
          amountMinor: sent.transfer,
          currency: sent.currency,
        });
        expect(await reconcileInstructions(deps, system)).toMatchObject({
          ok: true,
          value: { paid: 1 },
        });
      }
      expect((await parts()).map((part) => part.state)).toEqual(['paid', 'paid', 'paid']);
    });

    it('pays a seller who was already paid for more orders than one query can name', async () => {
      // Prisma refuses a query with more than 32,766 parameters; a read that names each item or
      // each item's payout broke at 10,922 paid orders (P2029).
      const { sellerId, sellerOrderId } = await seller(20000n);
      const settled = Array.from({ length: 111 }, () => ids.next<'Payout'>());
      const perPayout = 100;
      await sql.query(
        `WITH made AS (INSERT INTO commission_payouts.payouts
           (id, market_id, tenant_id, seller_id, currency, gross_minor, netted_minor, transfer_minor,
            approval_mode, minimum_minor, slot_at, state, created_at, state_changed_at, version)
         SELECT p, $2, $3, $4, $5, $6, $6, 0, 'AUTO', $7, $8, 'settled-by-netting', $8, $8, 1
           FROM unnest($1::uuid[]) AS p
         RETURNING id)
         INSERT INTO commission_payouts.payout_items
           (market_id, payout_id, seller_order_id, tenant_id, seller_id, currency, amount_minor)
         SELECT $2, made.id, gen_random_uuid(), $3, $4, $5, 1000
           FROM made, generate_series(1, $9::int)`,
        [
          settled,
          market.marketId,
          market.tenantId,
          sellerId,
          currency,
          1000 * perPayout,
          fixture.minimum,
          new Date(T0.epochMilliseconds),
          perPayout,
        ],
      );
      const position = await value(market, () => payouts.position(market, sellerId));
      expect(position.itemAmounts.size).toBe(settled.length * perPayout);
      expect(position.takenAmounts.size).toBe(settled.length * perPayout);
      expect(position.nettedTotal).toBe(BigInt(1000 * perPayout * settled.length));

      expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { failed: 0 } });
      const next = (await liveOf(sellerId)).find((payout) => !settled.includes(payout.id));
      expect(next).toMatchObject({ gross: 20000n, netted: 0n, transfer: 20000n });
      expect((await value(market, () => payouts.findWithItems(market, next!.id)))?.items).toEqual([
        { sellerOrderId, amount: 20000n },
      ]);
    });

    it('goes on to the next seller when one cannot be worked out, and pays that one an hour later', async () => {
      const broken = await seller(20000n);
      const healthy = await seller(30000n);
      const position = jest
        .spyOn(payouts, 'position')
        .mockImplementation((target, sellerId) =>
          sellerId === broken.sellerId
            ? Promise.reject(new Error('P2029'))
            : PrismaPayoutRepository.prototype.position.call(payouts, target, sellerId),
        );
      try {
        expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { failed: 1 } });
      } finally {
        position.mockRestore();
      }
      expect(await liveOf(broken.sellerId)).toEqual([]);
      expect(await liveOf(healthy.sellerId)).toHaveLength(1);
      expect(security.events.map((event) => event.payload)).toEqual([
        { sellerId: broken.sellerId, reason: 'run-failed' },
      ]);

      clock.advance(Temporal.Duration.from({ hours: 1 }));
      expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { failed: 0 } });
      expect(await liveOf(broken.sellerId)).toHaveLength(1);
      expect(await liveOf(healthy.sellerId)).toHaveLength(1);
    });

    it('posts a transfer that arrives late once, however often it is told, and keeps it back', async () => {
      const { sellerId } = await seller(20000n);
      // An earlier payout of 12,000 whose send was given up.
      const items = [item(12000n)];
      const sentPayout = newPayout(sellerId, items);
      await store(sentPayout, items);
      await value(market, () =>
        payouts.change(
          market,
          sentPayout,
          moveTo(sentPayout, 'not-sent', T0.add({ minutes: 20 }), {
            outcomeCode: 'payout-unwound',
          }),
        ),
      );
      const transferExecutionId = ids.next<'TransferExecution'>();
      const holdsAt = (reversedMinor: bigint) =>
        payments.stored.set(transferExecutionId, {
          instructionKey: sentPayout.id,
          state: 'executed',
          sellerId,
          amountMinor: 12000n,
          currency,
          reversedMinor,
        });
      const deliver = () =>
        applyTransferChange(deps, system, {
          delivery: issueDelivery(
            {
              eventId: ids.next<'event'>(),
              subscriber: 'commission-payouts.apply-transfer-change',
              attempt: 1,
            },
            market,
            () => clock.now(),
          ),
          transferExecutionId,
          sellerId,
        });
      holdsAt(0n);
      const answers = await Promise.all([deliver(), deliver(), deliver()]);
      expect(answers.map((a) => (a.ok ? a.value : a.error.code)).sort()).toEqual([
        'late-posted',
        'unchanged',
        'unchanged',
      ]);
      expect((await runPayouts(deps, system)).ok).toBe(true);
      const [next] = await liveOf(sellerId);
      expect(next).toMatchObject({ gross: 20000n, netted: 12000n, transfer: 8000n });

      holdsAt(12000n);
      expect(await deliver()).toEqual(ok('late-posted'));
      const position = await value(market, () => payouts.position(market, sellerId));
      expect(position.lateTransfers).toEqual(new Map([[currency, 0n]]));
    });

    it('makes one payout when two runs race for the same seller', async () => {
      const { sellerId } = await seller(20000n);
      const results = await Promise.all([runPayouts(deps, system), runPayouts(deps, system)]);
      expect(results.every((result) => result.ok)).toBe(true);
      expect(await liveOf(sellerId)).toHaveLength(1);
    });

    it('voids a waiting payout when a hold is placed on its seller order, and proposes the money again', async () => {
      const { sellerId, sellerOrderId } = await seller(20000n);
      await runPayouts(deps, system);
      const [waiting] = await liveOf(sellerId);
      await value(market, () =>
        holds.insertIfAbsent(market, {
          id: ids.next<'PayoutHold'>(),
          sellerId,
          sellerOrderId,
          reason: 'dispute',
          origin: 'system',
          sourceRef: randomUUID(),
          placedBy: null,
          placedAt: T0,
          releasedAt: null,
          releasedBy: null,
          releaseReason: null,
        }),
      );
      clock.advance(Temporal.Duration.from({ minutes: 15 }));
      expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { voided: 1 } });
      expect((await liveOf(sellerId))[0]).toMatchObject({
        id: waiting!.id,
        state: 'voided',
        outcomeCode: 'voided.hold',
      });
      // The item was freed: the position no longer holds the seller order.
      expect(
        (await value(market, () => payouts.position(market, sellerId))).itemAmounts.has(
          sellerOrderId,
        ),
      ).toBe(false);
    });

    it('keeps an approved payout and a seller waiting while the balance is short, then pays both', async () => {
      const first = await seller(20000n);
      await runPayouts(deps, system);
      const [waiting] = await liveOf(first.sellerId);
      await approvePayout(deps, admin, { payoutId: waiting!.id, amountMinor: '20000' });
      payments.balance = { availableMinor: 19999n, pendingMinor: 5n };
      clock.advance(Temporal.Duration.from({ minutes: 15 }));
      expect(await runPayouts(deps, system)).toMatchObject({
        ok: true,
        value: { instructed: 0, waitingForBalance: 1, alerts: 1 },
      });
      const check = () => value(market, () => deps.funding.find(market, currency));
      expect(await check()).toMatchObject({
        outcome: 'short',
        availableMinor: 19999n,
        pendingMinor: 5n,
        neededMinor: 20000n,
        waitingMinor: 20000n,
        waitingCount: 1,
        refusedAt: null,
      });
      expect((await check())!.shortAlertedAt?.equals(clock.now())).toBe(true);

      payments.balance = 'unavailable';
      clock.advance(Temporal.Duration.from({ minutes: 15 }));
      await runPayouts(deps, system);
      expect(await check()).toMatchObject({ outcome: 'unreadable', availableMinor: null });

      // What other tests of this file left on its way is taken off the balance.
      const onTheWay = await value(market, () => payouts.sumInstructing(market, currency));
      payments.balance = { availableMinor: 20000n + onTheWay, pendingMinor: 0n };
      clock.advance(Temporal.Duration.from({ minutes: 15 }));
      expect(await runPayouts(deps, system)).toMatchObject({ ok: true, value: { instructed: 1 } });
      expect(await liveOf(first.sellerId)).toMatchObject([{ state: 'instructed' }]);
      expect(await check()).toMatchObject({ outcome: 'enough', waitingCount: 0 });
      expect(await check()).toMatchObject({ missingMinor: null, aboveLimit: null });

      // What the run writes about a transfer permitted above the limit is read back, and overwritten.
      const last = (await check())!;
      const aboveLimit = { payoutId: waiting!.id, amountMinor: 700_000n, count: 2 };
      const short = {
        ...{ ...last, refusedAt: undefined, outcome: 'short' as const },
        ...{ neededMinor: 900_000n, waitingMinor: 900_000n, waitingCount: 3 },
        ...{ missingMinor: 800_000n, aboveLimit },
      };
      await value(market, () => deps.funding.save(market, short));
      expect(await check()).toMatchObject({ missingMinor: 800_000n, aboveLimit });
      await value(market, () => deps.funding.save(market, { ...last, refusedAt: undefined }));
      expect(await check()).toMatchObject({ missingMinor: null, aboveLimit: null });
    });

    it('pays the slot of a payout refused for lack of balance again, an hour later', async () => {
      const { sellerId } = await seller(20000n);
      await runPayouts(deps, system);
      const [waiting] = await liveOf(sellerId);
      await approvePayout(deps, admin, { payoutId: waiting!.id, amountMinor: '20000' });
      const accepted = payments.instructAnswer;
      payments.instructAnswer = {
        kind: 'refused',
        code: 'payments.transfer.insufficient-platform-balance',
      };
      clock.advance(Temporal.Duration.from({ minutes: 15 }));
      await runPayouts(deps, system);
      const refusal = await value(market, () => deps.funding.find(market, currency));
      expect(refusal?.refusedAt?.equals(clock.now())).toBe(true);
      payments.instructAnswer = accepted;
      await runPayouts(deps, system);
      // A new payout for the same slot, which an admin approves like the first.
      expect(await liveOf(sellerId)).toMatchObject([
        { state: 'awaiting-approval', slotAt: waiting!.slotAt },
        { state: 'not-sent' },
      ]);
    });

    it('reads approved payouts by slot, the newest payout, and what is being sent', async () => {
      const at = (hours: number) => T0.add({ hours });
      const make = async (slot: number, amount: bigint, state: 'approved' | 'instructing') => {
        const sellerId = ids.next<'Seller'>();
        const items = [{ sellerOrderId: ids.next<'SellerOrder'>(), amount }];
        const payout = openPayout({
          id: ids.next<'Payout'>(),
          sellerId,
          currency,
          items,
          netted: 0n,
          approvalMode: state === 'approved' ? 'MANUAL' : 'AUTO',
          firstPayout: false,
          minimum: 1n,
          slotAt: at(slot),
          now: at(slot),
        });
        await value(market, () => payouts.insert(market, payout, items));
        if (state === 'approved') {
          const approved = approve(payout, amount, ids.next<'Account'>(), at(slot));
          if (!approved.ok) throw new Error('not approved');
          await value(market, () => payouts.change(market, payout, approved.value));
        }
        return payout;
      };
      const later = await make(-3, 7n, 'approved');
      const earlier = await make(-9, 8n, 'approved');
      const before = await value(market, () => payouts.sumInstructing(market, currency));
      const sending = await make(-5, 11n, 'instructing');
      const found = (await value(market, () => payouts.listApprovedBySlot(market, 100))).map(
        (row) => row.id,
      );
      expect(found.filter((one) => one === later.id || one === earlier.id)).toEqual([
        earlier.id,
        later.id,
      ]);
      expect(await value(market, () => payouts.sumInstructing(market, currency))).toBe(
        before + 11n,
      );
      expect(await value(market, () => payouts.sumInstructing(market, 'XXX'))).toBe(0n);
      expect((await value(market, () => payouts.findNewest(market, sending.sellerId)))?.id).toBe(
        sending.id,
      );
    });

    it('does not touch another Market', async () => {
      const { sellerId } = await seller(20000n);
      const elsewhere = testCallContext(other, 'system', 'cp-run-other');
      await runPayouts(deps, elsewhere);
      expect(await liveOf(sellerId)).toEqual([]);
    });
  });
});

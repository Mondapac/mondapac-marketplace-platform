import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { reportPauseEnd } from '../../src/modules/payments/domain/payout-account-report';
import { PrismaConnectedAccountStore } from '../../src/modules/payments/infrastructure/prisma-connected-account-store';
import { PrismaPayoutAccountReportStore } from '../../src/modules/payments/infrastructure/prisma-payout-account-report-store';
import { PrismaStripeEventInbox } from '../../src/modules/payments/infrastructure/prisma-stripe-event-inbox';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  randomUUID,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// "This wasn't me" on PostgreSQL, as the application role, for both Market fixtures: one report per
// change, each step written once, and the one way back of a payout pause: withdrawn by the owner,
// settled by an admin, no other report open, never before the waiting period ends.

const NOW = Temporal.Now.instant().round('second');
const HOUR = { hours: 1 };
const CHECK = '23514';
const DENIED = '42501';
const FOREIGN_KEY = '23503';
const RESTRICT = '23001';
const OWNER = randomUUID();
const ADMIN = randomUUID();
let sequence = 0;
const nextRef = (kind: string) => `${kind}_test_${process.pid}_${(sequence += 1)}_${Date.now()}`;

describe.each(TEST_MARKETS)('payout account reports in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let accounts: PrismaConnectedAccountStore;
  let reports: PrismaPayoutAccountReportStore;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    accounts = new PrismaConnectedAccountStore(db.service);
    reports = new PrismaPayoutAccountReportStore(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const seller = async () => {
    const sellerId = randomUUID();
    await value(market, () => accounts.insert(market, sellerId, NOW));
    await value(market, () => accounts.linkRef(market, sellerId, nextRef('acct'), NOW));
    return sellerId;
  };
  const row = async (sellerId: string) =>
    (await value(market, () => accounts.find(market, sellerId)))!;
  /** One recorded change; a `closed` one has no waiting period. */
  const change = async (
    sellerId: string,
    kind: 'updated' | 'closed' | 'replaced' = 'updated',
    at: Temporal.Instant = NOW,
    externalAccountHmac?: string,
  ) => {
    const before = await row(sellerId);
    const until = kind === 'closed' ? null : at.add({ hours: 24 });
    const id = randomUUID();
    const written = await value(market, () =>
      accounts.recordChange(
        market,
        sellerId,
        {
          ...{ id, kind, detectedAt: at, coolingOffUntil: until },
          ...{ sourceEventId: nextRef('evt'), detectedBy: 'webhook' as const },
          ...(externalAccountHmac === undefined ? {} : { externalAccountHmac }),
        },
        before.lastChangeId,
        until ?? before.coolingOffUntil,
        at,
      ),
    );
    expect(written).toBe('recorded');
    return id;
  };
  const report = async (
    sellerId: string,
    changeId: string,
    channel: 'seller-panel' | 'support' = 'seller-panel',
    target = market,
  ) => {
    const id = randomUUID();
    const stored = await value(target, () =>
      reports.insert(target, {
        ...{ id, changeId, sellerId, channel },
        ...{ reportedBy: OWNER, reportedAt: NOW },
      }),
    );
    return stored ? id : null;
  };
  /** The pause of a report, moved as the application moves it. */
  const pause = async (sellerId: string) => {
    const until = reportPauseEnd(NOW);
    const { payoutsPausedUntil } = await row(sellerId);
    expect(
      await value(market, () =>
        accounts.movePause(market, sellerId, payoutsPausedUntil, until, NOW),
      ),
    ).toBe(true);
    return until;
  };
  const endPause = async (sellerId: string, end: Temporal.Instant) => {
    const { payoutsPausedUntil } = await row(sellerId);
    return value(market, () => accounts.movePause(market, sellerId, payoutsPausedUntil, end, NOW));
  };

  it('keeps one report per change and channel, read by seller and by what is open', async () => {
    const sellerId = await seller();
    const changeId = await change(sellerId);
    const id = (await report(sellerId, changeId))!;
    expect(await report(sellerId, changeId)).toBeNull();
    const open = await value(market, () => reports.openOf(market, sellerId));
    expect(open).toMatchObject([
      { id, changeId, sellerId, channel: 'seller-panel', reportedAt: NOW, withdrawnAt: null },
    ]);
    expect(await value(market, () => reports.ofChanges(market, sellerId, [changeId]))).toEqual(
      open,
    );
    expect(await value(market, () => reports.changeOf(market, sellerId, changeId))).toMatchObject({
      id: changeId,
      kind: 'updated',
    });
    // Support reports beside the owner, once.
    expect(await report(sellerId, changeId, 'support')).not.toBeNull();
    expect(await report(sellerId, changeId, 'support')).toBeNull();
    expect(await value(market, () => reports.openOf(market, sellerId))).toHaveLength(2);
    // Nothing for another seller or another Market.
    const stranger = await seller();
    expect(await value(market, () => reports.changeOf(market, stranger, changeId))).toBeNull();
    expect(await value(other, () => reports.changeOf(other, sellerId, changeId))).toBeNull();
    expect(await value(other, () => reports.openOf(other, sellerId))).toEqual([]);
    await expect(report(stranger, changeId)).rejects.toThrow();
    await expect(report(sellerId, changeId, 'seller-panel', other)).rejects.toThrow();
  });

  it('writes each step once, and nothing after the resolution', async () => {
    const sellerId = await seller();
    const id = (await report(sellerId, await change(sellerId)))!;
    const step = (work: () => Promise<boolean>) => value(market, work);
    expect(await step(() => reports.notePauseEnded(market, id, NOW.add(HOUR)))).toBe(true);
    expect(await step(() => reports.notePauseEnded(market, id, NOW.add(HOUR)))).toBe(false);
    expect(await step(() => reports.withdraw(market, id, OWNER, NOW.add(HOUR)))).toBe(true);
    expect(await step(() => reports.withdraw(market, id, OWNER, NOW.add(HOUR)))).toBe(false);
    await expect(
      sql.query(
        'UPDATE payments.payout_account_change_reports SET owner_withdrawn_at = NULL, owner_withdrawn_by_account_id = NULL WHERE id = $1',
        [id],
      ),
    ).rejects.toMatchObject({ code: RESTRICT });
    const settle = () =>
      reports.resolve(market, id, 'owner-confirmed', ADMIN, NOW.add({ hours: 2 }));
    expect(await step(settle)).toBe(true);
    expect(await step(settle)).toBe(false);
    expect(await value(market, () => reports.openOf(market, sellerId))).toEqual([]);
    await expect(
      sql.query(
        'UPDATE payments.payout_account_change_reports SET resolved_at = now() WHERE id = $1',
        [id],
      ),
    ).rejects.toMatchObject({ code: RESTRICT });
  });

  it('refuses an answer nobody may give, and every other write', async () => {
    const sellerId = await seller();
    const own = (await report(sellerId, await change(sellerId)))!;
    const support = (await report(
      sellerId,
      await change(sellerId, 'updated', NOW.add(HOUR)),
      'support',
    ))!;
    const settle = (id: string, resolution: string, more = '') =>
      sql.query(
        `UPDATE payments.payout_account_change_reports SET resolution_code = $2, resolved_at = now() + interval '1 day', resolved_by_account_id = $3${more} WHERE id = $1`,
        [id, resolution, ADMIN],
      );
    // Not withdrawn; made by support, even when a word from the panel is written beside it; unknown.
    await expect(settle(own, 'owner-confirmed')).rejects.toMatchObject({ code: CHECK });
    const withdrawn = `, owner_withdrawn_at = now() + interval '1 hour', owner_withdrawn_by_account_id = $3`;
    await expect(settle(support, 'owner-confirmed', withdrawn)).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(settle(own, 'whatever')).rejects.toMatchObject({ code: CHECK });
    for (const statement of [
      `UPDATE payments.payout_account_change_reports SET channel = 'support' WHERE id = '${own}'`,
      `UPDATE payments.payout_account_change_reports SET reported_at = now() WHERE id = '${own}'`,
      `DELETE FROM payments.payout_account_change_reports WHERE id = '${own}'`,
    ]) {
      await expect(sql.query(statement)).rejects.toMatchObject({ code: DENIED });
    }
    await expect(
      sql.query(
        `INSERT INTO payments.payout_account_change_reports (market_id, id, tenant_id, change_id, seller_id, channel, reported_by_account_id, reported_at) VALUES ($1, $2, $3, $4, $5, 'support', $6, now())`,
        [code, randomUUID(), market.tenantId, randomUUID(), sellerId, ADMIN],
      ),
    ).rejects.toMatchObject({ code: FOREIGN_KEY });
  });

  it('ends a pause early only after both steps, for no other report and not before the waiting period', async () => {
    const sellerId = await seller();
    const id = (await report(sellerId, await change(sellerId)))!;
    const until = await pause(sellerId);
    const waiting = (await row(sellerId)).coolingOffUntil!;
    await expect(endPause(sellerId, waiting)).rejects.toThrow();
    await value(market, () => reports.withdraw(market, id, OWNER, NOW.add(HOUR)));
    await expect(endPause(sellerId, waiting)).rejects.toThrow();

    const second = (await report(sellerId, await change(sellerId, 'closed', NOW.add(HOUR))))!;
    await value(market, () =>
      reports.resolve(market, id, 'owner-confirmed', ADMIN, NOW.add({ hours: 2 })),
    );
    await expect(endPause(sellerId, waiting)).rejects.toThrow();
    await value(market, () =>
      reports.resolve(market, second, 'account-closed', ADMIN, NOW.add({ hours: 2 })),
    );
    await expect(endPause(sellerId, waiting.subtract(HOUR))).rejects.toThrow();
    expect((await row(sellerId)).payoutsPausedUntil).toEqual(until);
    expect(await endPause(sellerId, waiting)).toBe(true);
    expect((await row(sellerId)).payoutsPausedUntil).toEqual(waiting);
  });

  it('never ends the pause of a report settled as a closed account', async () => {
    const sellerId = await seller();
    const id = (await report(sellerId, await change(sellerId)))!;
    await pause(sellerId);
    await value(market, () =>
      reports.resolve(market, id, 'account-closed', ADMIN, NOW.add({ hours: 2 })),
    );
    await expect(endPause(sellerId, (await row(sellerId)).coolingOffUntil!)).rejects.toThrow();
  });

  const end = async (sellerId: string, closed: boolean) => {
    const accountRef = (await row(sellerId)).accountRef!;
    return value(market, () => accounts.markClosed(market, { sellerId, accountRef }, closed, NOW));
  };

  it('closes an account once, keeps the later pause of a new change, and moves only the pause it read', async () => {
    const sellerId = await seller();
    await report(sellerId, await change(sellerId));
    const until = await pause(sellerId);
    await change(sellerId, 'updated', NOW.add(HOUR));
    expect((await row(sellerId)).payoutsPausedUntil).toEqual(until);
    expect(
      await value(market, () => accounts.movePause(market, sellerId, NOW, until.add(HOUR), NOW)),
    ).toBe(false);
    const close = () => end(sellerId, false);
    expect(await close()).toBe('ended');
    expect(await close()).toBe('already');
    expect(await row(sellerId)).toMatchObject({
      ...{ status: 'rejected', transfersActive: false, payoutsEnabled: false },
    });
    const due = await value(market, () => accounts.dueForScheduleSync(market, NOW, 200));
    expect(due.map((r) => r.sellerId)).not.toContain(sellerId);
  });

  const markClosed = (sellerId: string) => end(sellerId, true);
  const replace = async (sellerId: string) => {
    const closed = await row(sellerId);
    return value(market, () => accounts.replaceClosed(market, closed, OWNER, NOW.add(HOUR)));
  };

  it('replaces only a closed account without an open report, and keeps the closed one', async () => {
    const sellerId = await seller();
    const changeId = await change(sellerId);
    const before = await row(sellerId);
    expect(await replace(sellerId)).toBe(false);
    expect(await end(sellerId, false)).toBe('ended');
    expect(await markClosed(sellerId)).toBe('confirmed');
    expect(await markClosed(sellerId)).toBe('already');
    const id = (await report(sellerId, changeId))!;
    await expect(replace(sellerId)).rejects.toThrow();
    await value(market, () =>
      reports.resolve(market, id, 'account-closed', ADMIN, NOW.add({ hours: 2 })),
    );
    expect(await replace(sellerId)).toBe(true);
    expect(await row(sellerId)).toMatchObject({
      ...{ accountRef: null, accountSeq: 2, status: 'not-started', closedAt: null },
      ...{ firstBankPending: true, lastChangeId: before.lastChangeId },
      ...{ coolingOffUntil: before.coolingOffUntil, createdAt: NOW.add(HOUR) },
    });
    const ref = before.accountRef!;
    expect(await value(market, () => accounts.isReplaced(market, ref))).toBe(true);
    expect(await value(other, () => accounts.isReplaced(other, ref))).toBe(false);
    // The closed account is never linked to anybody again.
    await expect(
      value(market, () => accounts.linkRef(market, sellerId, ref, NOW)),
    ).rejects.toThrow();
    const stranger = randomUUID();
    await value(market, () => accounts.insert(market, stranger, NOW));
    await expect(
      value(market, () => accounts.linkRef(market, stranger, ref, NOW)),
    ).rejects.toThrow();
    // The first bank account of the new one is seen only together with its waiting period.
    await value(market, () => accounts.linkRef(market, sellerId, nextRef('acct'), NOW));
    await expect(
      sql.query(
        'UPDATE payments.connected_accounts SET first_bank_pending = false WHERE seller_id = $1',
        [sellerId],
      ),
    ).rejects.toMatchObject({ code: RESTRICT });
    // Not without the hash of that very bank account either.
    await expect(change(sellerId, 'replaced', NOW.add({ hours: 2 }))).rejects.toThrow();
    // A late word about the old account finds no row, and changes none.
    expect(await value(market, () => accounts.lockByRef(market, ref, NOW))).toBeNull();
    expect(
      await value(market, () =>
        accounts.markClosed(market, { sellerId, accountRef: ref }, true, NOW),
      ),
    ).toBe('already');
    await change(sellerId, 'replaced', NOW.add({ hours: 2 }), `hmac-sha256:k1:${'a'.repeat(64)}`);
    expect(await row(sellerId)).toMatchObject({ firstBankPending: false, accountSeq: 2 });
  });

  it('lets nobody go around the replacement', async () => {
    const sellerId = await seller();
    const set = (what: string) =>
      sql.query(`UPDATE payments.connected_accounts SET ${what} WHERE seller_id = $1`, [sellerId]);
    for (const what of [
      `account_ref = '${nextRef('acct')}'`,
      'account_ref = NULL',
      'account_seq = 2',
      "created_at = now() + interval '1 day'",
      `account_seq = 2, account_ref = NULL, status = 'not-started', first_bank_pending = true`,
    ]) {
      await expect(set(what)).rejects.toMatchObject({ code: RESTRICT });
    }
    await expect(set('closed_at = now()')).rejects.toMatchObject({ code: CHECK });
    await markClosed(sellerId);
    // Closed, but not kept anywhere; reopened; opened as another account.
    for (const what of [
      `account_seq = 2, account_ref = NULL, status = 'not-started', closed_at = NULL, first_bank_pending = true`,
      `closed_at = NULL`,
      `status = 'enabled', closed_at = NULL`,
    ]) {
      await expect(set(what)).rejects.toMatchObject({ code: RESTRICT });
    }
    await replace(sellerId);
    for (const statement of [
      `UPDATE payments.closed_connected_accounts SET closed_at = now()`,
      `DELETE FROM payments.closed_connected_accounts`,
    ]) {
      await expect(sql.query(statement)).rejects.toMatchObject({ code: DENIED });
    }
  });

  it('finds once the open reports whose pause ends soon', async () => {
    const sellerId = await seller();
    const id = (await report(sellerId, await change(sellerId)))!;
    const until = await pause(sellerId);
    const soon = async (now: Temporal.Instant) =>
      (
        await value(market, () => reports.endingSoon(market, now, now.add({ hours: 48 }), 200))
      ).some((r) => r.id === id);
    expect(await soon(until.subtract({ hours: 49 }))).toBe(false);
    expect(await soon(until.subtract({ hours: 48 }))).toBe(true);
    expect(await soon(until)).toBe(false);
    const at = until.subtract(HOUR);
    expect(await value(market, () => reports.notePauseEnding(market, id, at))).toBe(true);
    expect(await value(market, () => reports.notePauseEnding(market, id, at))).toBe(false);
    expect(await soon(at)).toBe(false);
  });

  it('keeps the event of an account that left', async () => {
    const inbox = new PrismaStripeEventInbox(db.service);
    const event = {
      eventId: nextRef('evt'),
      type: 'account.application.deauthorized' as const,
      objectId: nextRef('acct'),
      receivedAt: NOW,
    };
    expect(await value(market, () => inbox.record(market, event))).toBe('recorded');
    expect(await value(market, () => inbox.record(market, event))).toBe('duplicate');
  });
});

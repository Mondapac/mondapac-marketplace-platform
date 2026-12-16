import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { AgentExistsError } from '../../src/modules/agents/application/ports/agent.repository';
import type { AgentRecord } from '../../src/modules/agents/domain/agent';
import type { JoinCodeRecord } from '../../src/modules/agents/domain/join-code';
import { HmacJoinCodeSecrets } from '../../src/modules/agents/infrastructure/hmac-join-code-secrets';
import { PrismaAgentRepository } from '../../src/modules/agents/infrastructure/prisma-agent.repository';
import { PrismaJoinCodeRepository } from '../../src/modules/agents/infrastructure/prisma-join-code.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Agents B1 part 3b: the join on the database, as the application role, in both Market fixtures.
// The code row of an invitation is locked FOR UPDATE, so two joins at once count two wrong codes;
// one UPDATE counts a wrong code and closes the row at the fifth (CHECK: 5 attempts means
// closed); a row is reserved for one account, redeemed only by it (CHECK: redeemed by the
// reserved account), and its reservation is cleared only while it is open. The agents table
// keeps one row per account and per code, its identifier sealed with its HMAC or erased whole,
// its account and code never changed, nothing deleted; agents' outbox takes only agents types.

const T0 = Temporal.Instant.from('2026-12-16T09:00:00Z');
const CHECK = '23514';
const FOREIGN_KEY = '23503';
const DENIED = '42501';

describe.each(TEST_MARKETS)('agents join store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const secrets = new HmacJoinCodeSecrets({ 1: 'db-spec-agents-key-0123456789' }, 1);
  let db: Persistence;
  let sql: Client;
  let codes: PrismaJoinCodeRepository;
  let agents: PrismaAgentRepository;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    codes = new PrismaJoinCodeRepository(db.service);
    agents = new PrismaAgentRepository(db.service);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const inUnit = <T>(target: MarketContext, work: () => Promise<T>) =>
    db.unitOfWork.run(target, async () => ok(await work()));
  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await inUnit(target, work);
    if (!result.ok) throw new Error('unit');
    return result.value;
  };

  /** A new open code row of a fresh email in the Market. */
  async function newCode(target: MarketContext = market): Promise<JoinCodeRecord> {
    const record: JoinCodeRecord = {
      codeId: ids.next<'JoinCode'>(),
      invitationId: ids.next<'Invitation'>(),
      codeHmac: secrets.codeHmac('k1', target, secrets.newCode())!,
      emailHmac: secrets.emailHmac('k1', target, `${ids.next()}@example.com`)!,
      hmacKeyId: 'k1',
      startingRateBps: 1500,
      issuedBy: ids.next<'Account'>(),
      issuedAt: T0,
      expiresAt: T0.add({ hours: 72 }),
      failedAttempts: 0,
      reservedUntil: null,
      reservedAccountId: null,
      redeemedAt: null,
      redeemedAccountId: null,
      closedAt: null,
      revokedAt: null,
      revokedBy: null,
    };
    await value(target, () => codes.add(target, record));
    return record;
  }

  const agentOf = (
    row: JoinCodeRecord,
    accountId: Id<'Account'>,
    target: MarketContext = market,
  ): AgentRecord => ({
    agentId: ids.next<'Agent'>(),
    accountId,
    displayName: 'Agent Name',
    identifier: {
      scheme: target.marketId === 'AU' ? 'abn' : 'zz-corp-no',
      sealed: 'v1.c2VhbGVk',
      hmac: secrets.identifierHmac('k1', target, 'abn', '53004085616')!,
      hmacKeyId: 'k1',
    },
    taxRegistered: true,
    timeZone: 'Australia/Brisbane',
    joinedViaCodeId: row.codeId,
    createdAt: T0,
  });

  /** A code reserved for and redeemed by a new account, with its agents row. */
  async function joined(): Promise<{ row: JoinCodeRecord; agent: AgentRecord }> {
    const row = await newCode();
    const accountId = ids.next<'Account'>();
    const agent = agentOf(row, accountId);
    await value(market, async () => {
      await codes.reserve(market, row.codeId, accountId, T0, T0.add({ minutes: 10 }));
      await codes.redeem(market, row.codeId, accountId, T0);
      await agents.add(market, agent);
    });
    return { row, agent };
  }

  it('locks and reads the row of an invitation in its Market only', async () => {
    const row = await newCode();
    expect(await value(market, () => codes.lockForInvitation(market, row.invitationId))).toEqual(
      row,
    );
    expect(await value(other, () => codes.lockForInvitation(other, row.invitationId))).toBeNull();
    expect(
      await value(market, () => codes.lockForInvitation(market, ids.next<'Invitation'>())),
    ).toBeNull();
  });

  it('serialises two joins of the same code: both wrong codes are counted', async () => {
    const row = await newCode();
    const wrongCode = () =>
      value(market, async () => {
        const locked = (await codes.lockForInvitation(market, row.invitationId))!;
        await new Promise((resolve) => setTimeout(resolve, 50));
        return codes.countWrongCode(market, row.codeId, locked.failedAttempts, T0);
      });
    const counts = await Promise.all([wrongCode(), wrongCode()]);
    expect([...counts].sort()).toEqual([1, 2]);
    expect((await value(market, () => codes.findById(market, row.codeId)))!.failedAttempts).toBe(2);
  });

  it('counts a wrong code only from the count it read, and closes the row at the fifth', async () => {
    const row = await newCode();
    expect(await value(market, () => codes.countWrongCode(market, row.codeId, 1, T0))).toBeNull();
    expect(await value(other, () => codes.countWrongCode(other, row.codeId, 0, T0))).toBeNull();
    for (let seen = 0; seen < 4; seen += 1) {
      expect(await value(market, () => codes.countWrongCode(market, row.codeId, seen, T0))).toBe(
        seen + 1,
      );
    }
    const at = T0.add({ minutes: 3 });
    expect(await value(market, () => codes.countWrongCode(market, row.codeId, 4, at))).toBe(5);
    expect(await value(market, () => codes.findById(market, row.codeId))).toMatchObject({
      failedAttempts: 5,
      closedAt: at,
    });
    expect(await value(market, () => codes.countWrongCode(market, row.codeId, 5, at))).toBeNull();
  });

  it('refuses five attempts on an open row and a redemption by another account than the reserved one', async () => {
    const row = await newCode();
    await expect(
      sql.query(`UPDATE agents.join_codes SET failed_attempts = 5 WHERE code_id = $1`, [
        row.codeId,
      ]),
    ).rejects.toMatchObject({ code: CHECK, constraint: 'join_codes_dead_closed_check' });
    await expect(
      sql.query(
        `UPDATE agents.join_codes SET reserved_until = now(), reserved_account_id = $2,
           redeemed_at = now(), redeemed_account_id = $3, closed_at = now() WHERE code_id = $1`,
        [row.codeId, ids.next(), ids.next()],
      ),
    ).rejects.toMatchObject({ code: CHECK, constraint: 'join_codes_redeemed_reserved_check' });
  });

  it('reserves for one account, clears only that reservation, and redeems only by it', async () => {
    const row = await newCode();
    const account = ids.next<'Account'>();
    const stranger = ids.next<'Account'>();
    const until = T0.add({ minutes: 10 });
    expect(await value(other, () => codes.reserve(other, row.codeId, account, T0, until))).toBe(
      false,
    );
    expect(await value(market, () => codes.reserve(market, row.codeId, account, T0, until))).toBe(
      true,
    );
    expect(await value(market, () => codes.findOpenReservedFor(market, account))).toMatchObject({
      codeId: row.codeId,
      reservedAccountId: account,
      reservedUntil: until,
    });
    expect(await value(other, () => codes.findOpenReservedFor(other, account))).toBeNull();
    expect(await value(market, () => codes.clearReservation(market, row.codeId, stranger))).toBe(
      false,
    );
    expect(await value(market, () => codes.clearReservation(market, row.codeId, account))).toBe(
      true,
    );
    expect(await value(market, () => codes.findOpenReservedFor(market, account))).toBeNull();

    await value(market, () => codes.reserve(market, row.codeId, account, T0, until));
    expect(await value(market, () => codes.redeem(market, row.codeId, stranger, T0))).toBe(false);
    expect(await value(market, () => codes.redeem(market, row.codeId, account, T0))).toBe(true);
    expect(await value(market, () => codes.findById(market, row.codeId))).toMatchObject({
      reservedAccountId: account,
      redeemedAccountId: account,
      redeemedAt: T0,
      closedAt: T0,
    });
    // Closed: final. No second redemption, no clearing, not found as open.
    expect(await value(market, () => codes.redeem(market, row.codeId, account, T0))).toBe(false);
    expect(await value(market, () => codes.clearReservation(market, row.codeId, account))).toBe(
      false,
    );
    expect(await value(market, () => codes.findOpenReservedFor(market, account))).toBeNull();
  });

  it('keeps the reservation of a redeemed row, one open reservation per account, and a live one', async () => {
    const { row } = await joined();
    await expect(
      sql.query(
        `UPDATE agents.join_codes SET reserved_account_id = NULL, reserved_until = NULL
           WHERE code_id = $1`,
        [row.codeId],
      ),
    ).rejects.toMatchObject({ code: CHECK, constraint: 'join_codes_redeemed_reserved_check' });

    const account = ids.next<'Account'>();
    const first = await newCode();
    const second = await newCode();
    const until = T0.add({ minutes: 10 });
    expect(await value(market, () => codes.reserve(market, first.codeId, account, T0, until))).toBe(
      true,
    );
    await expect(
      value(market, () => codes.reserve(market, second.codeId, account, T0, until)),
    ).rejects.toThrow(/join_codes_market_id_reserved_account_id_open_key/u);
    // A live reservation of another account is not taken over; one that ran out is.
    const stranger = ids.next<'Account'>();
    expect(
      await value(market, () => codes.reserve(market, first.codeId, stranger, T0, until)),
    ).toBe(false);
    expect(
      await value(market, () =>
        codes.reserve(market, first.codeId, stranger, until, until.add({ minutes: 10 })),
      ),
    ).toBe(true);
  });

  it('leaves the reservation of a revoked row as it was', async () => {
    const row = await newCode();
    const account = ids.next<'Account'>();
    await value(market, () =>
      codes.reserve(market, row.codeId, account, T0, T0.add({ minutes: 10 })),
    );
    await value(market, () => codes.revoke(market, row.codeId, T0, ids.next<'Account'>()));
    expect(await value(market, () => codes.clearReservation(market, row.codeId, account))).toBe(
      false,
    );
    expect(await value(market, () => codes.redeem(market, row.codeId, account, T0))).toBe(false);
  });

  it('stores an agent once per account and once per code, found in its Market only', async () => {
    const { row, agent } = await joined();
    expect(await value(market, () => agents.existsForAccount(market, agent.accountId))).toBe(true);
    expect(await value(other, () => agents.existsForAccount(other, agent.accountId))).toBe(false);

    await expect(
      value(market, () => agents.add(market, agentOf(row, agent.accountId))),
    ).rejects.toBeInstanceOf(AgentExistsError);
    await expect(
      value(market, () => agents.add(market, agentOf(row, ids.next<'Account'>()))),
    ).rejects.toBeInstanceOf(AgentExistsError);
    // The code of another Market is no code here.
    const elsewhere = await newCode(other);
    await expect(
      value(market, () => agents.add(market, agentOf(elsewhere, ids.next<'Account'>()))),
    ).rejects.toThrow(/agents_market_id_joined_via_code_id_fkey/u);
    const { rows } = await sql.query<{ n: string }>(
      `SELECT count(*) AS n FROM agents.agents WHERE joined_via_code_id = $1`,
      [elsewhere.codeId],
    );
    expect(rows[0]!.n).toBe('0');
  });

  it('keeps the identifier whole or erased whole, and refuses a malformed one', async () => {
    const { agent } = await joined();
    const update = (set: string, values: unknown[] = []) =>
      sql.query(`UPDATE agents.agents SET ${set} WHERE agent_id = $1`, [agent.agentId, ...values]);
    await expect(update('identifier_sealed = NULL')).rejects.toMatchObject({
      code: CHECK,
      constraint: 'agents_identifier_erased_check',
    });
    await expect(update(`identifier_sealed = 'plain 53004085616'`)).rejects.toMatchObject({
      code: CHECK,
      constraint: 'agents_identifier_sealed_check',
    });
    await expect(update(`identifier_hmac = '\\x00'::bytea`)).rejects.toMatchObject({
      code: CHECK,
    });
    await update(
      `identifier_scheme = NULL, identifier_sealed = NULL, identifier_hmac = NULL,
       hmac_key_id = NULL, erased_at = now(), updated_at = now()`,
    );
    await expect(update(`identifier_sealed = 'v1.YWdhaW4'`)).rejects.toMatchObject({
      code: CHECK,
      constraint: 'agents_identifier_erased_check',
    });
  });

  it('grants no change of the account, the code or the Market, and no DELETE', async () => {
    const { agent } = await joined();
    for (const set of [
      `account_id = '${ids.next()}'`,
      `joined_via_code_id = '${ids.next()}'`,
      `market_id = 'ZZ'`,
      `created_at = now()`,
    ]) {
      await expect(
        sql.query(`UPDATE agents.agents SET ${set} WHERE agent_id = $1`, [agent.agentId]),
      ).rejects.toMatchObject({ code: DENIED });
    }
    await expect(
      sql.query(`DELETE FROM agents.agents WHERE agent_id = $1`, [agent.agentId]),
    ).rejects.toMatchObject({ code: DENIED });
    await sql.query(
      `UPDATE agents.agents SET display_name = 'Renamed', version = 2, updated_at = now()
         WHERE agent_id = $1`,
      [agent.agentId],
    );
    // A join code with an agent cannot go away under it.
    await expect(
      sql.query(`DELETE FROM agents.join_codes WHERE code_id = $1`, [agent.joinedViaCodeId]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('refuses an agent of a code that does not exist', async () => {
    const ghost = { ...(await newCode()), codeId: ids.next<'JoinCode'>() };
    await expect(
      value(market, () => agents.add(market, agentOf(ghost, ids.next<'Account'>()))),
    ).rejects.toThrow(/agents_market_id_joined_via_code_id_fkey/u);
    await expect(
      sql.query(
        `INSERT INTO agents.agents (agent_id, market_id, tenant_id, account_id, display_name,
           identifier_scheme, identifier_sealed, identifier_hmac, hmac_key_id, tax_registered,
           time_zone, joined_via_code_id, version, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'X', 'abn', 'v1.eA', decode(repeat('ab', 32), 'hex'), 'k1',
           false, 'UTC', $5, 1, now(), now())`,
        [ids.next(), market.marketId, market.tenantId, ids.next(), ghost.codeId],
      ),
    ).rejects.toMatchObject({ code: FOREIGN_KEY });
  });

  it("takes only agents' event types in its outbox, and no DELETE", async () => {
    const insert = (type: string) =>
      sql.query(
        `INSERT INTO agents.outbox (event_id, market_id, tenant_id, type, aggregate_type,
           aggregate_id, aggregate_version, occurred_at, payload, correlation_id, causation_id)
         VALUES ($1, $2, $3, $4, 'agent', $5, 1, now(), '{}'::jsonb, 'db-test-correlation-0001', NULL)`,
        [ids.next(), market.marketId, market.tenantId, type, ids.next()],
      );
    await expect(insert('settings.agent-joined.v1')).rejects.toMatchObject({ code: CHECK });
    await insert('agents.agent-joined.v1');
    await expect(sql.query(`DELETE FROM agents.outbox`)).rejects.toMatchObject({ code: DENIED });
  });
});

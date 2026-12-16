import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { JoinCodeOpenError } from '../../src/modules/agents/application/ports/join-code.repository';
import type { JoinCodeRecord } from '../../src/modules/agents/domain/join-code';
import { HmacJoinCodeSecrets } from '../../src/modules/agents/infrastructure/hmac-join-code-secrets';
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

// Agents B1 part 3a: the join_codes table as the application role, in both Market fixtures. The
// repository stores and reads codes by Market only; one open code per email (the partial unique
// key answers JoinCodeOpenError, also for two units at once); the CHECKs refuse a half-written
// reservation, redemption or revocation; the trigger keeps the content and a closed code from
// changing; the grants allow no DELETE and no change of the content columns. Only this file
// writes agents.join_codes.

const T0 = Temporal.Instant.from('2026-12-16T09:00:00Z');
const CHECK = '23514';
const RESTRICT = '23001';
const DENIED = '42501';

describe.each(TEST_MARKETS)('agents join codes store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const secrets = new HmacJoinCodeSecrets({ 1: 'db-spec-agents-key-0123456789' }, 1);
  let db: Persistence;
  let sql: Client;
  let repository: PrismaJoinCodeRepository;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    repository = new PrismaJoinCodeRepository(db.service);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  /** A new open code of a fresh email (or the email given) in the Market. */
  const newCode = (
    target: MarketContext,
    email = `${ids.next()}@example.com`,
    overrides: Partial<JoinCodeRecord> = {},
  ): JoinCodeRecord => ({
    codeId: ids.next<'JoinCode'>(),
    invitationId: ids.next<'Invitation'>(),
    codeHmac: secrets.codeHmac('k1', target, secrets.newCode())!,
    emailHmac: secrets.emailHmac('k1', target, email)!,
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
    ...overrides,
  });
  const inUnit = <T>(target: MarketContext, work: () => Promise<T>) =>
    db.unitOfWork.run(target, async () => ok(await work()));
  const add = (target: MarketContext, record: JoinCodeRecord) =>
    inUnit(target, () => repository.add(target, record));

  it('stores a code, reads it back in its Market only, and finds it by the email HMAC', async () => {
    const record = newCode(market, 'reader@example.com');
    await add(market, record);
    const read = await inUnit(market, () => repository.findById(market, record.codeId));
    expect(read.ok && read.value).toEqual(record);
    const elsewhere = await inUnit(other, () => repository.findById(other, record.codeId));
    expect(elsewhere.ok && elsewhere.value).toBeNull();

    const open = await inUnit(market, () =>
      repository.openForEmail(market, [record.emailHmac, secrets.codeHmac('k1', market, 'x')!]),
    );
    expect(open.ok && open.value.map((r) => r.codeId)).toEqual([record.codeId]);
    const none = await inUnit(other, () => repository.openForEmail(other, [record.emailHmac]));
    expect(none.ok && none.value).toEqual([]);
  });

  it('keeps one open code per email; a closed one frees the email', async () => {
    const email = `one-open-${ids.next()}@example.com`;
    const first = newCode(market, email);
    await add(market, first);
    await expect(add(market, newCode(market, email))).rejects.toBeInstanceOf(JoinCodeOpenError);

    const closed = await inUnit(market, () =>
      repository.close(market, first.codeId, T0.add({ hours: 1 })),
    );
    expect(closed.ok && closed.value).toBe(true);
    const again = await inUnit(market, () =>
      repository.close(market, first.codeId, T0.add({ hours: 2 })),
    );
    expect(again.ok && again.value).toBe(false);
    await add(market, newCode(market, email));
  });

  it('lets one of two units at once store an open code of the same email', async () => {
    const email = `race-${ids.next()}@example.com`;
    const results = await Promise.allSettled([
      add(market, newCode(market, email)),
      add(market, newCode(market, email)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(JoinCodeOpenError);
  });

  it('revokes and closes an open code once, never across Markets', async () => {
    const record = newCode(market);
    await add(market, record);
    const admin = ids.next<'Account'>();
    const across = await inUnit(other, () =>
      repository.revoke(other, record.codeId, T0.add({ minutes: 5 }), admin),
    );
    expect(across.ok && across.value).toBe(false);
    const revoked = await inUnit(market, () =>
      repository.revoke(market, record.codeId, T0.add({ minutes: 5 }), admin),
    );
    expect(revoked.ok && revoked.value).toBe(true);
    const read = await inUnit(market, () => repository.findById(market, record.codeId));
    expect(read.ok && read.value).toMatchObject({
      revokedAt: T0.add({ minutes: 5 }),
      revokedBy: admin,
      closedAt: T0.add({ minutes: 5 }),
    });
    const twice = await inUnit(market, () =>
      repository.revoke(market, record.codeId, T0.add({ minutes: 6 }), admin),
    );
    expect(twice.ok && twice.value).toBe(false);
  });

  it('refuses half-written states, a code that opens again and a changed content', async () => {
    const record = newCode(market);
    await add(market, record);
    const update = (set: string, values: unknown[] = []) =>
      sql.query(`UPDATE agents.join_codes SET ${set} WHERE code_id = $1`, [
        record.codeId,
        ...values,
      ]);

    await expect(update('reserved_until = now()')).rejects.toMatchObject({ code: CHECK });
    await expect(update('redeemed_at = now(), closed_at = now()')).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(update('revoked_at = now(), closed_at = now()')).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(update('revoked_at = now(), revoked_by = $2', [ids.next()])).rejects.toMatchObject(
      { code: CHECK },
    );
    await expect(update('failed_attempts = 6')).rejects.toMatchObject({ code: CHECK });

    await update('failed_attempts = 2');
    await expect(update('failed_attempts = 1')).rejects.toMatchObject({ code: RESTRICT });
    await update('closed_at = $2', [new Date(T0.add({ hours: 1 }).epochMilliseconds)]);
    await expect(update('closed_at = NULL')).rejects.toMatchObject({ code: RESTRICT });
    // A closed code is final: no redemption, revocation, attempt or reservation afterwards.
    await expect(
      update('redeemed_at = now(), redeemed_account_id = $2', [ids.next()]),
    ).rejects.toMatchObject({ code: RESTRICT });
    await expect(update('revoked_at = now(), revoked_by = $2', [ids.next()])).rejects.toMatchObject(
      { code: RESTRICT },
    );
    await expect(update('failed_attempts = 3')).rejects.toMatchObject({ code: RESTRICT });
    await expect(
      update('reserved_until = now(), reserved_account_id = $2', [ids.next()]),
    ).rejects.toMatchObject({ code: RESTRICT });

    // Content columns: no column grant (the trigger is the second line for the owner role).
    await expect(update('expires_at = now()')).rejects.toMatchObject({ code: DENIED });
    await expect(update(`hmac_key_id = 'k2'`)).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM agents.join_codes WHERE code_id = $1`, [record.codeId]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('refuses a short HMAC, an unknown key id, a rate over 100 % and an expiry before the issue', async () => {
    const insert = (overrides: Partial<JoinCodeRecord>) =>
      add(market, newCode(market, undefined, overrides));
    await expect(insert({ codeHmac: new Uint8Array(16) })).rejects.toThrow(
      /join_codes_hmac_check/u,
    );
    await expect(insert({ hmacKeyId: 'k0' })).rejects.toThrow(/join_codes_hmac_key_id_check/u);
    await expect(insert({ startingRateBps: 10_001 })).rejects.toThrow(
      /join_codes_starting_rate_bps_check/u,
    );
    await expect(insert({ expiresAt: T0 })).rejects.toThrow(/join_codes_expires_at_check/u);
    const count = await sql.query<{ n: string }>(
      `SELECT count(*) AS n FROM agents.join_codes WHERE market_id = $1 AND starting_rate_bps > 10000`,
      [market.marketId],
    );
    expect(count.rows[0]!.n).toBe('0');
  });

  it('never matches an HMAC of one Market in the other', () => {
    const id = 'same@example.com';
    const here = secrets.emailHmac('k1', market, id)!;
    const there = secrets.emailHmac('k1', other, id)!;
    expect(Buffer.from(here).equals(Buffer.from(there))).toBe(false);
  });
});

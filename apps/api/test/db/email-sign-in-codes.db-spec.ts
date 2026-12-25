import { createHash, randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { EmailCodePolicy } from '../../src/modules/identity/domain/email-sign-in-code';
import { requestEmailSignInCode } from '../../src/modules/identity/domain/email-sign-in-code';
import { PrismaEmailSignInCodeRepository } from '../../src/modules/identity/infrastructure/email-code/prisma-email-sign-in-code.repository';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The sign-in code requests of buyer sign-in phase 1 on PostgreSQL, as the application role, for
// both Market fixtures: the one-row-per-address replace, the guarded statements (store, reserve,
// verify, complete), the constant-time match, the purge and the table's checks.

const hashOf = (text: string): Uint8Array => createHash('sha256').update(text).digest();

describe('email sign-in codes (database integration)', () => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const START = Temporal.Instant.from('2026-12-04T01:00:00Z');
  let db: Persistence;
  let sql: Client;
  let repository: PrismaEmailSignInCodeRepository;

  beforeAll(async () => {
    db = createPersistence();
    repository = new PrismaEmailSignInCodeRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const policyOf = (): EmailCodePolicy => {
      const identity = markets.get(market.marketId).identity;
      const emailCode = identity.emailCode!;
      return {
        challenge: identity.challenges!,
        resendSeconds: emailCode.resendSeconds,
        signUpWindowMinutes: emailCode.signUpWindowMinutes,
        failedThrottle: emailCode.failedThrottle,
        hourlyCap: emailCode.hourlyCap,
        popupSharePercent: emailCode.popupSharePercent,
      };
    };
    const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
      const result = await db.unitOfWork.run(market, async () => ok(await work()));
      if (!result.ok) throw new Error('unit failed');
      return result.value;
    };
    const read = async <T>(work: () => Promise<T>): Promise<T> => {
      const result = await db.unitOfWork.run(market, async () => ok(await work()), {
        readOnly: true,
      });
      if (!result.ok) throw new Error('read failed');
      return result.value;
    };
    /** A fresh request of a new address, stored, with its browser-token hash. */
    const stored = async (now = START, address = `ec-${randomUUID()}@example.com`) => {
      const request = requestEmailSignInCode({
        id: randomUUID() as Id<'EmailSignInCode'>,
        marketId: market.marketId,
        emailTyped: address,
        emailNormalized: address.toLowerCase(),
        policy: policyOf(),
        now,
      });
      const token = hashOf(`token-${request.id}`);
      await inUnit(() => repository.replace(market, request, token));
      return { request, token };
    };

    it('keeps one request per address: a new one replaces the old and its browser token', async () => {
      const { request: first, token: firstToken } = await stored();
      const { request: second, token: secondToken } = await stored(
        START.add({ seconds: 60 }),
        first.emailTyped,
      );

      expect(await read(() => repository.findById(market, first.id))).toBeNull();
      expect(await read(() => repository.findByBrowserTokenHash(market, firstToken))).toBeNull();
      expect(await read(() => repository.findByEmail(market, first.emailNormalized))).toEqual(
        second,
      );
      expect(await read(() => repository.findByBrowserTokenHash(market, secondToken))).toEqual(
        second,
      );
    });

    it('never finds a request of the other Market', async () => {
      const { request, token } = await stored();
      const other = marketOf(otherMarketOf(code));
      const otherRead = async <T>(work: () => Promise<T>): Promise<T> => {
        const result = await db.unitOfWork.run(other, async () => ok(await work()), {
          readOnly: true,
        });
        if (!result.ok) throw new Error('read failed');
        return result.value;
      };

      expect(await otherRead(() => repository.findById(other, request.id))).toBeNull();
      expect(await otherRead(() => repository.findByBrowserTokenHash(other, token))).toBeNull();
      expect(
        await otherRead(() => repository.findByEmail(other, request.emailNormalized)),
      ).toBeNull();
    });

    it('stores the code once, only while open, and matches it in constant time', async () => {
      const { request } = await stored();
      const right = hashOf('123456');

      expect(await inUnit(() => repository.codeMatches(market, request.id, right))).toBe(false);
      expect(await inUnit(() => repository.storeCode(market, request.id, right, START))).toBe(true);
      expect(
        await inUnit(() => repository.storeCode(market, request.id, hashOf('654321'), START)),
      ).toBe(false);
      expect(await inUnit(() => repository.codeMatches(market, request.id, right))).toBe(true);
      expect(await inUnit(() => repository.codeMatches(market, request.id, hashOf('1')))).toBe(
        false,
      );
      expect((await read(() => repository.findById(market, request.id)))!.mailed).toBe(true);

      const { request: late } = await stored();
      expect(await inUnit(() => repository.storeCode(market, late.id, right, late.expiresAt))).toBe(
        false,
      );
    });

    it('reserves no more checks than allowed, even when they race', async () => {
      const { request } = await stored();
      await inUnit(() => repository.storeCode(market, request.id, hashOf('111111'), START));
      const max = policyOf().challenge.maxAttempts;

      const results = await Promise.all(
        Array.from({ length: max + 3 }, () =>
          inUnit(() => repository.reserveAttempt(market, request.id, max, START)),
        ),
      );

      expect(results.filter(Boolean)).toHaveLength(max);
      expect((await read(() => repository.findById(market, request.id)))!.attempts).toBe(max);
    });

    it('reserves no check on an unmailed or expired request', async () => {
      const { request } = await stored();
      expect(await inUnit(() => repository.reserveAttempt(market, request.id, 5, START))).toBe(
        false,
      );
      await inUnit(() => repository.storeCode(market, request.id, hashOf('111111'), START));
      expect(
        await inUnit(() => repository.reserveAttempt(market, request.id, 5, request.expiresAt)),
      ).toBe(false);
    });

    it('verifies once, and completes a verified request once within its window', async () => {
      const { request } = await stored();
      await inUnit(() => repository.storeCode(market, request.id, hashOf('222222'), START));
      const end = START.add({ minutes: policyOf().signUpWindowMinutes });

      expect(await inUnit(() => repository.markCompleted(market, request.id, START, end))).toBe(
        false,
      );
      expect(await inUnit(() => repository.markVerified(market, request.id, START))).toBe(true);
      expect(await inUnit(() => repository.markVerified(market, request.id, START))).toBe(false);
      expect(
        await inUnit(() =>
          repository.markCompleted(market, request.id, end.add({ seconds: 1 }), end),
        ),
      ).toBe(false);

      const both = await Promise.all([
        inUnit(() => repository.markCompleted(market, request.id, START, end)),
        inUnit(() => repository.markCompleted(market, request.id, START, end)),
      ]);

      expect(both.filter(Boolean)).toHaveLength(1);
      const row = (await read(() => repository.findById(market, request.id)))!;
      expect(row.verifiedAt).toEqual(START);
      expect(row.completedAt).toEqual(START);
    });

    it('purges expired, out-of-window and completed requests, and keeps open ones', async () => {
      const now = START.add({ hours: 5 });
      const windowEnd = now.subtract({ minutes: policyOf().signUpWindowMinutes });
      const { request: expired } = await stored(START);
      const { request: open } = await stored(now);
      const { request: verifiedOld } = await stored(START);
      await inUnit(() => repository.storeCode(market, verifiedOld.id, hashOf('3'), START));
      await inUnit(() => repository.markVerified(market, verifiedOld.id, START));
      const { request: verifiedNew } = await stored(now);
      await inUnit(() => repository.storeCode(market, verifiedNew.id, hashOf('4'), now));
      await inUnit(() => repository.markVerified(market, verifiedNew.id, now));
      const { request: completed } = await stored(now);
      await inUnit(() => repository.storeCode(market, completed.id, hashOf('5'), now));
      await inUnit(() => repository.markVerified(market, completed.id, now));
      await inUnit(() => repository.markCompleted(market, completed.id, now, null));

      const purged = await inUnit(() => repository.purgeExpired(market, now, windowEnd));

      expect(purged).toBeGreaterThanOrEqual(3);
      expect(await read(() => repository.findById(market, expired.id))).toBeNull();
      expect(await read(() => repository.findById(market, verifiedOld.id))).toBeNull();
      expect(await read(() => repository.findById(market, completed.id))).toBeNull();
      expect(await read(() => repository.findById(market, open.id))).not.toBeNull();
      expect(await read(() => repository.findById(market, verifiedNew.id))).not.toBeNull();
    });
  });

  describe('the table', () => {
    const insert = (overrides: Record<string, unknown>) => {
      const row: Record<string, unknown> = {
        id: randomUUID(),
        market_id: 'AU',
        tenant_id: 'default',
        email_typed: `check-${randomUUID()}@example.com`,
        email_normalized: `check-${randomUUID()}@example.com`,
        browser_token_hash: Buffer.from(hashOf(randomUUID())),
        code_hash: null,
        attempts: 0,
        expires_at: '2026-12-04T01:05:00Z',
        verified_at: null,
        completed_at: null,
        created_at: '2026-12-04T01:00:00Z',
        ...overrides,
      };
      const columns = Object.keys(row);
      return sql.query(
        `INSERT INTO identity.email_sign_in_codes (${columns.join(', ')})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(row),
      );
    };

    it.each([
      ['a short browser token hash', { browser_token_hash: Buffer.alloc(8) }],
      ['negative attempts', { attempts: -1 }],
      ['an expiry before creation', { expires_at: '2026-12-04T00:00:00Z' }],
      ['a verification without a code', { verified_at: '2026-12-04T01:01:00Z' }],
      [
        'a completion without a verification',
        { code_hash: Buffer.from(hashOf('x')), completed_at: '2026-12-04T01:01:00Z' },
      ],
    ])('refuses %s', async (_name, overrides) => {
      await expect(insert(overrides)).rejects.toThrow(/violates check constraint/);
    });

    it('allows the two email-code throttle kinds, the global one without an account', async () => {
      const { rows } = await sql.query<{ definition: string }>(
        `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
         WHERE conname IN ('sign_in_throttles_kind_check', 'sign_in_throttles_account_key_check')`,
      );
      const definitions = rows.map((row) => row.definition).join('\n');

      expect(definitions).toContain('email-code.account');
      expect(definitions).toContain('email-code.global');
    });
  });
});

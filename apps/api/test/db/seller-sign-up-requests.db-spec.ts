import { createHash, randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { SellerSignUpHolder } from '../../src/modules/identity/application/ports/seller-sign-up-request.repository';
import {
  requestSellerSignUp,
  type SellerSignUpRequest,
} from '../../src/modules/identity/domain/seller-sign-up-request';
import { MarketConfigIdentityPolicy } from '../../src/modules/identity/infrastructure/market-config-identity-policy';
import { PrismaSellerSignUpRequestRepository } from '../../src/modules/identity/infrastructure/seller-sign-up/prisma-seller-sign-up-request.repository';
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

// The seller sign-up requests of ADR-0071 decision 6 on PostgreSQL, as the application role, for
// both Market fixtures: one row per address, the reference swapped once for a browser, the guarded
// statements (store, reserve, verify, complete), the purge and the table's checks.

const hashOf = (text: string): Uint8Array => createHash('sha256').update(text).digest();

describe('seller sign-up requests (database integration)', () => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const START = Temporal.Instant.from('2026-12-26T01:00:00Z');
  let db: Persistence;
  let sql: Client;
  let repository: PrismaSellerSignUpRequestRepository;

  beforeAll(async () => {
    db = createPersistence();
    repository = new PrismaSellerSignUpRequestRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  const unit = async <T>(
    market: MarketContext,
    work: () => Promise<T>,
    options: { readOnly?: true } = {},
  ): Promise<T> => {
    const result = await db.unitOfWork.run(market, async () => ok(await work()), options);
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const policy = new MarketConfigIdentityPolicy(markets).sellerSignUpCodePolicy(market)!;
    const inUnit = <T>(work: () => Promise<T>) => unit(market, work);
    const read = <T>(work: () => Promise<T>) => unit(market, work, { readOnly: true });

    /** A fresh request of a new address, stored, held by the hash of `<kind>-<id>`. */
    const stored = async (
      kind: SellerSignUpHolder['kind'],
      now = START,
      address = `Su-${randomUUID()}@example.com`,
      latest: SellerSignUpRequest | null = null,
    ) => {
      const request = requestSellerSignUp({
        id: randomUUID() as Id<'SellerSignUpRequest'>,
        marketId: market.marketId,
        emailTyped: address,
        emailNormalized: address.toLowerCase(),
        displayName: 'Amina Rahman',
        policy,
        now,
      });
      const hash = hashOf(`${kind}-${request.id}`);
      await inUnit(() => repository.replace(market, request, { kind, hash }, latest));
      return { request, hash };
    };
    /** As {@link stored}, opened by a browser and mailed the code `digits`. */
    const mailed = async (digits = '123456', now = START) => {
      const { request } = await stored('browser', now);
      await inUnit(() => repository.storeCode(market, request.id, hashOf(digits), now));
      return request;
    };

    it('keeps one request per address: a new one ends the old, its holder and its code', async () => {
      const { request: first, hash } = await stored('browser');
      await inUnit(() => repository.storeCode(market, first.id, hashOf('1'), START));
      await inUnit(() => repository.reserveAttempt(market, first.id, 5, START));
      await inUnit(() => repository.markVerified(market, first.id, START));
      const { request: second } = await stored(
        'reference',
        START.add({ seconds: 60 }),
        first.emailTyped,
        await read(() => repository.findById(market, first.id)),
      );

      expect(await read(() => repository.findById(market, first.id))).toBeNull();
      expect(await read(() => repository.findByBrowserTokenHash(market, hash))).toBeNull();
      expect(await read(() => repository.findByEmail(market, first.emailNormalized))).toEqual(
        second,
      );
      expect(await inUnit(() => repository.codeMatches(market, second.id, hashOf('1')))).toBe(
        false,
      );
    });

    it('replaces only the row that was read: not a newer one, nor one verified since', async () => {
      const first = await mailed();
      const again = async (latest: SellerSignUpRequest) => {
        const request = { ...latest, id: randomUUID() as Id<'SellerSignUpRequest'> };
        const holder = { kind: 'browser', hash: hashOf(`again-${request.id}`) } as const;
        const replaced = await inUnit(() => repository.replace(market, request, holder, latest));
        return { request, replaced };
      };

      const second = await again(first);
      expect(second.replaced).toBe(true);
      expect((await again(first)).replaced).toBe(false);

      await inUnit(() => repository.storeCode(market, second.request.id, hashOf('7'), START));
      await inUnit(() => repository.markVerified(market, second.request.id, START));
      expect((await again(second.request)).replaced).toBe(false);
      const row = await read(() => repository.findByEmail(market, first.emailNormalized));
      expect(row).toMatchObject({ id: second.request.id, verifiedAt: START });

      // The same address in the other Market is another row.
      const other = marketOf(otherMarketOf(code));
      const elsewhere = {
        ...first,
        id: randomUUID() as Id<'SellerSignUpRequest'>,
        marketId: other.marketId,
      };
      const holder = { kind: 'reference', hash: hashOf(elsewhere.id) } as const;
      await unit(other, () => repository.replace(other, elsewhere, holder, null));
      expect(await read(() => repository.findByEmail(market, first.emailNormalized))).toEqual(row);
    });

    it('leaves one row when two requests for one address race', async () => {
      const address = `race-${randomUUID()}@example.com`;
      await Promise.all([
        stored('reference', START, address),
        stored('reference', START, address),
        stored('reference', START, address),
      ]);
      const { rows } = await sql.query(
        'SELECT id FROM identity.seller_sign_up_requests WHERE market_id = $1 AND email_normalized = $2',
        [code, address],
      );
      expect(rows).toHaveLength(1);
    });

    it('swaps a reference for a browser once, even when two race', async () => {
      const { request, hash } = await stored('reference');
      const browsers = ['a', 'b'].map((name) => hashOf(`${name}-${request.id}`));
      expect(await read(() => repository.findByBrowserTokenHash(market, browsers[0]!))).toBeNull();

      const opened = await Promise.all(
        browsers.map((browser) => inUnit(() => repository.open(market, hash, browser, START))),
      );

      expect(opened.filter(Boolean)).toHaveLength(1);
      const [winner, loser] = opened[0] ? browsers : [...browsers].reverse();
      expect(await read(() => repository.findByBrowserTokenHash(market, winner!))).toEqual(request);
      expect(await read(() => repository.findByBrowserTokenHash(market, loser!))).toBeNull();
      expect(await inUnit(() => repository.open(market, hash, loser!, START))).toBe(false);
    });

    it('opens no expired reference, and none of the other Market', async () => {
      const { request, hash } = await stored('reference');
      const browser = hashOf(`late-${request.id}`);
      expect(await inUnit(() => repository.open(market, hash, browser, request.expiresAt))).toBe(
        false,
      );
      const other = marketOf(otherMarketOf(code));
      expect(await unit(other, () => repository.open(other, hash, browser, START))).toBe(false);
      const options = { readOnly: true } as const;
      expect(await unit(other, () => repository.findById(other, request.id), options)).toBeNull();
      expect(
        await unit(other, () => repository.findByEmail(other, request.emailNormalized), options),
      ).toBeNull();
    });

    it('stores the code once, only while open, and matches it', async () => {
      const { request } = await stored('reference');
      const right = hashOf('123456');
      const store = (hash: Uint8Array, now = START) =>
        inUnit(() => repository.storeCode(market, request.id, hash, now));

      expect(await store(right, request.expiresAt)).toBe(false);
      expect(await store(right)).toBe(true);
      expect(await store(hashOf('654321'))).toBe(false);
      expect(await inUnit(() => repository.codeMatches(market, request.id, right))).toBe(true);
      expect(await inUnit(() => repository.codeMatches(market, request.id, hashOf('1')))).toBe(
        false,
      );
      expect((await read(() => repository.findById(market, request.id)))!.mailed).toBe(true);
    });

    it('reserves no more checks than allowed, even when they race', async () => {
      const max = policy.challenge.maxAttempts;
      const unsent = (await stored('browser')).request;
      const request = await mailed();
      const reserve = (id: Id<'SellerSignUpRequest'>, now = START) =>
        inUnit(() => repository.reserveAttempt(market, id, max, now));
      expect(await reserve(unsent.id)).toBe(false);
      expect(await reserve(request.id, request.expiresAt)).toBe(false);

      const results = await Promise.all(Array.from({ length: max + 3 }, () => reserve(request.id)));

      expect(results.filter(Boolean)).toHaveLength(max);
      expect((await read(() => repository.findById(market, request.id)))!.attempts).toBe(max);
    });

    it('verifies once and is used once, even when two race', async () => {
      const request = await mailed();
      const complete = () => inUnit(() => repository.markCompleted(market, request.id, START));
      const verify = () => inUnit(() => repository.markVerified(market, request.id, START));
      expect(await complete()).toBe(false);
      expect((await Promise.all([verify(), verify()])).filter(Boolean)).toHaveLength(1);
      expect((await Promise.all([complete(), complete()])).filter(Boolean)).toHaveLength(1);

      const row = (await read(() => repository.findById(market, request.id)))!;
      expect(row.verifiedAt).toEqual(START);
      expect(row.completedAt).toEqual(START);
    });

    it('purges requests past their window and used ones, and keeps the others', async () => {
      const now = START.add({ hours: 5 });
      const before = now.subtract({ minutes: policy.passwordWindowMinutes });
      const old = (await stored('reference', START)).request;
      const oldVerified = await mailed('1', START);
      await inUnit(() => repository.markVerified(market, oldVerified.id, START));
      const open = (await stored('reference', now)).request;
      // Its code ended a minute ago: this browser may still ask for a new one.
      const resendable = (
        await stored('browser', now.subtract({ seconds: policy.challenge.lifetimeSeconds + 60 }))
      ).request;
      const verified = await mailed('2', now);
      await inUnit(() => repository.markVerified(market, verified.id, now));
      const used = await mailed('3', now);
      await inUnit(() => repository.markVerified(market, used.id, now));
      await inUnit(() => repository.markCompleted(market, used.id, now));

      await inUnit(() => repository.purgeExpired(market, before));

      const left = async (id: Id<'SellerSignUpRequest'>) =>
        (await read(() => repository.findById(market, id))) !== null;
      expect(await Promise.all([old, oldVerified, used].map((r) => left(r.id)))).toEqual([
        false,
        false,
        false,
      ]);
      expect(await Promise.all([open, resendable, verified].map((r) => left(r.id)))).toEqual([
        true,
        true,
        true,
      ]);
    });
  });

  describe('the table', () => {
    const bytes = (text: string) => Buffer.from(hashOf(text));
    const insert = (overrides: Record<string, unknown>) => {
      const row: Record<string, unknown> = {
        id: randomUUID(),
        market_id: 'AU',
        tenant_id: 'default',
        email_typed: `check-${randomUUID()}@example.com`,
        email_normalized: `check-${randomUUID()}@example.com`,
        display_name: 'Amina',
        reference_hash: null,
        browser_token_hash: bytes(randomUUID()),
        code_hash: null,
        attempts: 0,
        expires_at: '2026-12-26T01:05:00Z',
        verified_at: null,
        completed_at: null,
        created_at: '2026-12-26T01:00:00Z',
        ...overrides,
      };
      const columns = Object.keys(row);
      return sql.query(
        `INSERT INTO identity.seller_sign_up_requests (${columns.join(', ')})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(row),
      );
    };
    const verified = { code_hash: bytes('x'), verified_at: '2026-12-26T01:01:00Z' };

    it('takes a plain row', async () => {
      await expect(insert({})).resolves.toBeDefined();
    });

    it.each([
      ['two holders', { reference_hash: bytes('r') }],
      ['no holder', { browser_token_hash: null }],
      ['a short browser token hash', { browser_token_hash: Buffer.alloc(8) }],
      ['a short reference hash', { browser_token_hash: null, reference_hash: Buffer.alloc(8) }],
      ['a short code hash', { code_hash: Buffer.alloc(8) }],
      ['an empty name', { display_name: '' }],
      ['an untrimmed name', { display_name: ' Amina' }],
      ['a name with a control character', { display_name: 'Ami\u0007na' }],
      ['a name over 100 characters', { display_name: 'a'.repeat(101) }],
      ['negative attempts', { attempts: -1 }],
      ['an expiry before creation', { expires_at: '2026-12-26T00:00:00Z' }],
      ['a verification without a code', { verified_at: '2026-12-26T01:01:00Z' }],
      [
        'a verification before a browser opened it',
        { ...verified, browser_token_hash: null, reference_hash: bytes('v') },
      ],
      [
        'a completion without a verification',
        { code_hash: bytes('x'), completed_at: '2026-12-26T01:01:00Z' },
      ],
    ])('refuses %s', async (_name, overrides) => {
      await expect(insert(overrides)).rejects.toThrow(/violates check constraint/);
    });
  });
});

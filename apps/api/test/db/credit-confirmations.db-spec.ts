import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import {
  ACCOUNT_REPOSITORY,
  type AccountRepository,
} from '../../src/modules/identity/application/ports/account.repository';
import {
  CREDIT_CONFIRMATION_REPOSITORY,
  type CreditConfirmationRepository,
} from '../../src/modules/identity/application/ports/credit-confirmation.repository';
import {
  SESSION_REPOSITORY,
  type SessionRepository,
} from '../../src/modules/identity/application/ports/session.repository';
import {
  STEP_UP_REPOSITORY,
  type StepUpRepository,
} from '../../src/modules/identity/application/ports/step-up.repository';
import {
  CREDIT_SPEND_ACTION,
  type CreditConfirmationCode,
} from '../../src/modules/identity/domain/credit-confirmation';
import { openSession } from '../../src/modules/identity/domain/session';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { createTestApp } from '../support/test-app';
import { TEST_MARKETS } from '../support/test-config';
import { marketOf, otherMarketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The buyer's credit confirmation on PostgreSQL (marketing 3.1e), as the application role, for
// both Market fixtures: one code per session, the guarded statements, what a change of the
// sign-in details removes, the race of a check and a change, the purge and the table's checks.

const newId = <T extends string>(): Id<T> => randomUUID() as Id<T>;
const hashOf = (text: string): Uint8Array => createHash('sha256').update(text).digest();
const T0 = Temporal.Instant.from('2026-12-25T10:00:00Z');

describe('credit confirmations (database integration)', () => {
  let app: NestExpressApplication;
  let sql: Client;
  let repository: CreditConfirmationRepository;
  let accounts: AccountRepository;
  let stepUp: StepUpRepository;
  let units: UnitOfWork;

  beforeAll(async () => {
    ({ app } = await createTestApp({ env: { DATABASE_URL: testDatabaseUrl() } }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    repository = app.get<CreditConfirmationRepository>(CREDIT_CONFIRMATION_REPOSITORY);
    accounts = app.get<AccountRepository>(ACCOUNT_REPOSITORY);
    stepUp = app.get<StepUpRepository>(STEP_UP_REPOSITORY);
    units = app.get<UnitOfWork>(UNIT_OF_WORK);
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  async function customer(code: string, population = 'customer'): Promise<Id<'Account'>> {
    const id = newId<'Account'>();
    await sql.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
       email_normalized, display_name, status, email_verified_at, signed_up_at, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, $4, 'Buyer', 'active', $5, $5, 1, $5)`,
      [id, code, population, `credit-${id}@example.com`, T0.toString()],
    );
    return id;
  }

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
      const result = await units.run(market, async () => ok(await work()));
      if (!result.ok) throw new Error('unit refused');
      return result.value;
    };

    async function session(accountId: Id<'Account'>): Promise<Id<'Session'>> {
      const id = newId<'Session'>();
      await inUnit(() =>
        app.get<SessionRepository>(SESSION_REPOSITORY).add(
          market,
          openSession({
            id,
            marketId: market.marketId,
            accountId,
            population: 'customer',
            sellerId: null,
            transport: 'cookie',
            lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
            now: Temporal.Now.instant(),
          }),
          new Uint8Array(randomBytes(32)),
        ),
      );
      return id;
    }

    async function stored(
      accountId: Id<'Account'>,
      sessionId: Id<'Session'>,
      now = T0,
    ): Promise<CreditConfirmationCode> {
      const request: CreditConfirmationCode = {
        id: newId(),
        marketId: market.marketId,
        accountId,
        sessionId,
        attempts: 0,
        mailed: false,
        expiresAt: now.add({ minutes: 5 }),
        createdAt: now,
      };
      await inUnit(() => repository.replace(market, request));
      return request;
    }

    it('keeps one code per session, and one Market never sees the code of another', async () => {
      const accountId = await customer(code);
      const [one, two] = [await session(accountId), await session(accountId)];
      const first = await stored(accountId, one);
      const beside = await stored(accountId, two);
      const second = await stored(accountId, one, T0.add({ minutes: 1 }));

      expect(await inUnit(() => repository.findById(market, first.id))).toBeNull();
      expect(await inUnit(() => repository.findBySession(market, one))).toEqual(second);
      expect(await inUnit(() => repository.findBySession(market, two))).toEqual(beside);
      const other = marketOf(otherMarketOf(code));
      const read = await units.run(other, async () =>
        ok([
          await repository.findById(other, second.id),
          await repository.findBySession(other, one),
          await repository.signInStateOf(other, accountId),
        ]),
      );
      expect(read).toEqual(ok([null, null, null]));
    });

    it('stores the hash once while open, and matches only it', async () => {
      const accountId = await customer(code);
      const request = await stored(accountId, await session(accountId));
      const right = hashOf('123456');

      expect(await inUnit(() => repository.codeMatches(market, request.id, right))).toBe(false);
      expect(await inUnit(() => repository.reserveAttempt(market, request.id, 5, T0))).toBe(false);
      expect(
        await inUnit(() => repository.storeCode(market, request.id, right, request.expiresAt)),
      ).toBe(false);
      expect(await inUnit(() => repository.storeCode(market, request.id, right, T0))).toBe(true);
      expect(await inUnit(() => repository.storeCode(market, request.id, hashOf('2'), T0))).toBe(
        false,
      );
      expect(await inUnit(() => repository.codeMatches(market, request.id, right))).toBe(true);
      expect(await inUnit(() => repository.codeMatches(market, request.id, hashOf('2')))).toBe(
        false,
      );
    });

    it('reserves no more checks than allowed and gives a used code to one caller, in a race', async () => {
      const accountId = await customer(code);
      const request = await stored(accountId, await session(accountId));
      await inUnit(() => repository.storeCode(market, request.id, hashOf('1'), T0));

      const reserved = await Promise.all(
        Array.from({ length: 5 }, () =>
          inUnit(() => repository.reserveAttempt(market, request.id, 3, T0)),
        ),
      );
      expect(reserved.filter(Boolean)).toHaveLength(3);
      const removed = await Promise.all(
        [1, 2].map(() => inUnit(() => repository.remove(market, request.id))),
      );
      expect(removed.filter(Boolean)).toHaveLength(1);
    });

    it('a change of the sign-in details removes the codes and confirmations of every session', async () => {
      const accountId = await customer(code);
      const neighbour = await customer(code);
      const [one, two] = [await session(accountId), await session(accountId)];
      const besides = await session(neighbour);
      await stored(accountId, two);
      const kept = await stored(neighbour, besides);
      await inUnit(async () => {
        await stepUp.recordProof(market, one, CREDIT_SPEND_ACTION, T0);
        await stepUp.recordProof(market, two, CREDIT_SPEND_ACTION, T0);
        await stepUp.recordProof(market, besides, CREDIT_SPEND_ACTION, T0);
      });
      await inUnit(() => repository.recordSignInChange(market, accountId, T0));

      const after = await inUnit(async () => ({
        proofs: [
          await stepUp.proofOf(market, one, CREDIT_SPEND_ACTION),
          await stepUp.proofOf(market, two, CREDIT_SPEND_ACTION),
        ],
        code: await repository.findBySession(market, two),
        state: await repository.signInStateOf(market, accountId),
        neighbourProof: await stepUp.proofOf(market, besides, CREDIT_SPEND_ACTION),
        neighbourCode: await repository.findById(market, kept.id),
        neighbourState: await repository.signInStateOf(market, neighbour),
      }));
      expect(after.proofs).toEqual([null, null]);
      expect(after.code).toBeNull();
      expect(after.state).toEqual({ active: true, emailVerified: true, signInChangedAt: T0 });
      expect(after.neighbourProof).toEqual(T0);
      expect(after.neighbourCode).toEqual(kept);
      expect(after.neighbourState!.signInChangedAt).toBeNull();
      // Outside the aggregate: the account's own version does not move.
      const { rows } = await sql.query<{ version: number }>(
        'SELECT version FROM identity.accounts WHERE market_id = $1 AND id = $2',
        [code, accountId],
      );
      expect(rows).toEqual([{ version: 1 }]);
    });

    it('answers and changes customer accounts only', async () => {
      const seller = await customer(code, 'seller');

      expect(await inUnit(() => repository.signInStateOf(market, seller))).toBeNull();
      await expect(inUnit(() => repository.recordSignInChange(market, seller, T0))).rejects.toThrow(
        /not a customer account/,
      );
    });

    /**
     * Runs `first` in a unit and, once it holds the account's row, starts `second` in its own
     * unit. Resolves when both ended; fails unless `second` really waited for `first`.
     */
    async function race<T>(first: () => Promise<void>, second: () => Promise<T>): Promise<T> {
      let holds!: () => void;
      let release!: () => void;
      const held = new Promise<void>((resolve) => (holds = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      const one = inUnit(async () => {
        await first();
        holds();
        await released;
      });
      await held;
      const two = inUnit(second);
      const state = await Promise.race([
        two.then(() => 'finished'),
        new Promise((resolve) => setTimeout(() => resolve('waiting'), 200)),
      ]);
      release();
      await one;
      expect(state).toBe('waiting');
      return two;
    }

    // A check holds the account's row lock while it confirms (as VerifyCreditConfirmation does).
    // The change waits for it, and then removes what the check wrote.
    it('leaves no confirmation when a change waits for a check that wins the lock', async () => {
      const accountId = await customer(code);
      const sessionId = await session(accountId);

      await race(
        async () => {
          expect(await accounts.lockCredential(market, accountId)).toBe(true);
          await stepUp.recordProof(market, sessionId, CREDIT_SPEND_ACTION, T0);
        },
        () => repository.recordSignInChange(market, accountId, T0),
      );

      expect(await inUnit(() => stepUp.proofOf(market, sessionId, CREDIT_SPEND_ACTION))).toBeNull();
      expect(
        (await inUnit(() => repository.signInStateOf(market, accountId)))!.signInChangedAt,
      ).toEqual(T0);
    });

    it('shows the change, and no code, to a check that waited for it', async () => {
      const accountId = await customer(code);
      const sessionId = await session(accountId);
      await stored(accountId, sessionId);

      const seen = await race(
        () => repository.recordSignInChange(market, accountId, T0),
        async () => {
          await accounts.lockCredential(market, accountId);
          return {
            changed: (await repository.signInStateOf(market, accountId))!.signInChangedAt,
            code: await repository.findBySession(market, sessionId),
          };
        },
      );

      expect(seen).toEqual({ changed: T0, code: null });
    });

    it('purges expired codes, and a code goes with its session', async () => {
      const accountId = await customer(code);
      const [one, two] = [await session(accountId), await session(accountId)];
      const old = await stored(accountId, one, T0.subtract({ hours: 1 }));
      const open = await stored(accountId, two);

      expect(await inUnit(() => repository.purgeExpired(market, T0))).toBeGreaterThanOrEqual(1);
      expect(await inUnit(() => repository.findById(market, old.id))).toBeNull();
      expect(await inUnit(() => repository.findById(market, open.id))).toEqual(open);

      await sql.query('DELETE FROM identity.sessions WHERE market_id = $1 AND id = $2', [
        code,
        two,
      ]);
      expect(await inUnit(() => repository.findById(market, open.id))).toBeNull();
    });
  });

  describe('the table', () => {
    it.each([
      ['a short hash', { code_hash: Buffer.alloc(8) }, 'code_hash_check'],
      ['negative attempts', { attempts: -1 }, 'attempts_check'],
      ['a check of a code that was never mailed', { attempts: 1 }, 'attempts_check'],
      ['an expiry before creation', { expires_at: '2026-12-25T09:00:00Z' }, 'expires_at_check'],
      ['a session that does not exist', {}, 'session_id_fkey'],
    ])('refuses %s', async (_name, overrides, constraint) => {
      const row: Record<string, unknown> = {
        id: randomUUID(),
        market_id: 'AU',
        tenant_id: 'default',
        account_id: randomUUID(),
        session_id: randomUUID(),
        code_hash: null,
        attempts: 0,
        expires_at: '2026-12-25T10:05:00Z',
        created_at: '2026-12-25T10:00:00Z',
        ...overrides,
      };
      const columns = Object.keys(row);
      await expect(
        sql.query(
          `INSERT INTO identity.credit_confirmation_codes (${columns.join(', ')})
           VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        ),
      ).rejects.toMatchObject({ constraint: expect.stringContaining(constraint) as string });
    });

    it('lets the application change only the hash and the attempts', async () => {
      await expect(
        sql.query(`UPDATE identity.credit_confirmation_codes SET session_id = $1 WHERE false`, [
          randomUUID(),
        ]),
      ).rejects.toThrow(/permission denied/);
    });
  });
});

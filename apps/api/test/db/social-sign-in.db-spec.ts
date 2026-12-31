import { prismaSessions } from '../support/acting-sessions';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type {
  PasswordHasher,
  PasswordHasherBusy,
  PasswordVerification,
} from '../../src/modules/identity/application/ports/password-hasher';
import type { CreditConfirmationRepository } from '../../src/modules/identity/application/ports/credit-confirmation.repository';
import type {
  ProviderIdentity,
  SignInProviders,
} from '../../src/modules/identity/application/ports/sign-in-providers';
import { LinkSignInProvider } from '../../src/modules/identity/application/use-cases/link-sign-in-provider.use-case';
import { SignInWithProvider } from '../../src/modules/identity/application/use-cases/sign-in-with-provider.use-case';
import { IDENTITY_EVENTS } from '../../src/modules/identity/domain/events';
import { MarketConfigIdentityPolicy } from '../../src/modules/identity/infrastructure/market-config-identity-policy';
import type { SignUpSource } from '../../src/modules/identity/domain/sign-up-source';
import { PrismaAccountRepository } from '../../src/modules/identity/infrastructure/prisma-account.repository';
import { PrismaSignInRecordRepository } from '../../src/modules/identity/infrastructure/sessions/prisma-sign-in-record.repository';
import { RandomSessionTokens } from '../../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { HmacFlowSecrets } from '../../src/modules/identity/infrastructure/social/hmac-flow-secrets';
import { PrismaSignUpSourceRepository } from '../../src/modules/identity/infrastructure/sign-up-sources/prisma-sign-up-source.repository';
import { PrismaExternalIdentityRepository } from '../../src/modules/identity/infrastructure/social/prisma-external-identity.repository';
import type { AccessDecision, AuthorisationCheck } from '../../src/platform/authz';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import { PrismaSubjectKeyStore } from '../../src/platform/persistence/prisma-subject-key-store';
import { LocalKeyWrapper } from '../../src/platform/subject-keys/local-key-wrapper';
import { NodeSubjectKeyService } from '../../src/platform/subject-keys/node-subject-key-service';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { ids } from './outbox-support';
import { createPersistence, marketOf, modelMap, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';
import { createSecurityEvents } from '../../src/platform/persistence/audit/prisma-security-events';

// Social sign-in on PostgreSQL, as the application role, for both Market fixtures: the real
// repositories, unit of work, tokens and flow secrets; the provider and the hasher are stand-ins
// (the provider adapter is tested on its own). Covers the new table's keys, checks and cascade.

class StubHasher implements PasswordHasher {
  hash(plain: string): Promise<Result<string, PasswordHasherBusy>> {
    return Promise.resolve(ok(`$argon2id$v=19$m=65536,t=3,p=1$fake$${plain}`));
  }
  verify(): Promise<Result<PasswordVerification, PasswordHasherBusy>> {
    return Promise.resolve(ok({ matches: false, needsRehash: false }));
  }
}

const allow: AuthorisationCheck = {
  check: (): Promise<AccessDecision> => Promise.resolve({ allowed: true }),
};

describe('social sign-in (database integration)', () => {
  const clock = new FixedClock(Temporal.Instant.from('2026-10-19T00:00:00Z'));
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const flowSecrets = new HmacFlowSecrets();
  let person: ProviderIdentity;
  const providers: SignInProviders = {
    configured: () => ['google', 'facebook'],
    authorizationUrl: () => 'https://provider.test/auth',
    exchange: () => Promise.resolve(ok(person)),
    oneTapClientId: () => null,
    verifyCredential: () => Promise.resolve(err('provider.unavailable' as const)),
  };
  let db: Persistence;
  let sql: Client;
  let accounts: PrismaAccountRepository;
  let identities: PrismaExternalIdentityRepository;
  let signIn: SignInWithProvider;
  let link: LinkSignInProvider;
  let signInChange: jest.Mock;
  let warnings: jest.SpyInstance;

  beforeAll(async () => {
    db = createPersistence();
    const catalogue = new EventCatalogue();
    catalogue.register('identity', IDENTITY_EVENTS);
    catalogue.seal();
    accounts = new PrismaAccountRepository(
      db.service,
      new NodeSubjectKeyService(
        new PrismaSubjectKeyStore(db.service, db.unitOfWork),
        new LocalKeyWrapper({ nodeEnv: 'test', nodeEnvExplicit: true }),
        clock,
      ),
    );
    identities = new PrismaExternalIdentityRepository(db.service);
    signIn = new SignInWithProvider(createUseCaseGate(markets, allow), {
      unitOfWork: db.unitOfWork,
      accounts,
      externalIdentities: identities,
      signUpSources: new PrismaSignUpSourceRepository(db.service),
      sessions: prismaSessions(db.service),
      records: new PrismaSignInRecordRepository(db.service),
      securityEvents: createSecurityEvents('identity', { ids, clock }),
      hasher: new StubHasher(),
      tokens: new RandomSessionTokens(),
      outbox: new PrismaOutboxWriterFactory(
        modelMap,
        db.service,
        catalogue,
        ids,
        NO_PERMISSION_KEYS,
      ).forModule('identity'),
      signInProviders: providers,
      signInSwitches: { switchedOn: () => Promise.resolve(['google'] as const) },
      flowSecrets,
      policy: new MarketConfigIdentityPolicy(markets),
      clock,
      ids,
    });
    signInChange = jest.fn(() => Promise.resolve());
    link = new LinkSignInProvider(createUseCaseGate(markets, allow), {
      unitOfWork: db.unitOfWork,
      creditConfirmations: {
        recordSignInChange: signInChange,
      } as unknown as CreditConfirmationRepository,
      accounts,
      externalIdentities: identities,
      sessions: prismaSessions(db.service),
      records: new PrismaSignInRecordRepository(db.service),
      securityEvents: createSecurityEvents('identity', { ids, clock }),
      signInProviders: providers,
      signInSwitches: { switchedOn: () => Promise.resolve(['google', 'facebook'] as const) },
      flowSecrets,
      clock,
      ids,
    });
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  beforeEach(() => {
    warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warnings.mockRestore());

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const context = () => testCallContext(market, 'anonymous', `db-social-${randomUUID()}`);
    /** One read in a read-only unit (the repositories run only inside a unit). */
    const read = async <T>(work: () => Promise<T>): Promise<T> => {
      const result = await db.unitOfWork.run(market, async () => ok(await work()), {
        readOnly: true,
      });
      if (!result.ok) throw new Error('read failed');
      return result.value;
    };
    const attempt = (signUpSource: SignUpSource | null = null) => {
      const flowSecret = flowSecrets.issue();
      const { state } = flowSecrets.derive(flowSecret, market, 'google', 'sign-in')!;
      return signIn.execute(context(), {
        provider: 'google',
        code: 'code',
        state,
        flowSecret,
        client: { origin: '10.1.2.3', address: '10.1.2.3' },
        signUpSource,
      });
    };

    it('creates a verified account and its identity once, then signs the same person in', async () => {
      const subject = `sub-${randomUUID()}`;
      person = { subject, email: `${subject}@example.com`, emailVerified: true };

      const first = await attempt();
      const second = await attempt();

      expect(first).toMatchObject({ ok: true, value: { code: 'signed-in', created: true } });
      expect(second).toMatchObject({ ok: true, value: { code: 'signed-in', created: false } });
      const row = await read(() => identities.findBySubject(market, 'google', subject));
      expect(row).not.toBeNull();
      const account = await read(() => accounts.findById(market, row!.accountId));
      expect(account!.isEmailVerified).toBe(true);
      expect(account!.state.population).toBe('customer');
      expect(await read(() => identities.findForAccount(market, row!.accountId, 'google'))).toEqual(
        row,
      );
    });

    it('answers link-required for an email a password account holds, and writes nothing', async () => {
      const subject = `sub-${randomUUID()}`;
      person = { subject, email: `${subject}@example.com`, emailVerified: true };
      const first = await attempt();
      expect(first.ok).toBe(true);
      // Another provider subject with the same email: never connected automatically.
      person = { ...person, subject: `${subject}-other` };

      expect(await attempt()).toEqual({ ok: false, error: { code: 'link-required' } });
      expect(
        await read(() => identities.findBySubject(market, 'google', `${subject}-other`)),
      ).toBeNull();
    });

    it('holds a Facebook identity beside the Google one, and no unknown provider', async () => {
      const subject = `sub-${randomUUID()}`;
      person = { subject, email: `${subject}@example.com`, emailVerified: true };
      expect((await attempt()).ok).toBe(true);
      const row = (await read(() => identities.findBySubject(market, 'google', subject)))!;

      const added = await db.unitOfWork.run(market, () =>
        identities.add(market, { ...row, provider: 'facebook', subject: '9988776655' }),
      );

      expect(added.ok).toBe(true);
      const found = await read(() => identities.findBySubject(market, 'facebook', '9988776655'));
      expect(found!.accountId).toBe(row.accountId);
      await expect(
        sql.query(
          `INSERT INTO identity.external_identities
             (market_id, tenant_id, provider, subject, account_id, created_at)
           SELECT market_id, tenant_id, 'myspace', subject, account_id, created_at
           FROM identity.external_identities WHERE market_id = $1 AND subject = $2`,
          [market.marketId, subject],
        ),
      ).rejects.toMatchObject({ constraint: 'external_identities_provider_check' });
    });

    it('answers email-needed for an unknown person without an email, and writes a record', async () => {
      const subject = `sub-${randomUUID()}`;
      person = { subject, email: null, emailVerified: false };

      expect(await attempt()).toEqual({ ok: false, error: { code: 'email-needed' } });
      expect(await read(() => identities.findBySubject(market, 'google', subject))).toBeNull();
      const records = await sql.query(
        `SELECT account_id FROM identity.sign_in_records
         WHERE market_id = $1 AND outcome = 'provider.email-needed'`,
        [market.marketId],
      );
      expect(records.rows).toEqual([{ account_id: null }]);
    });

    it('keeps a sign-in record of a new connection, in the unit that connects it', async () => {
      const subject = `sub-${randomUUID()}`;
      person = { subject, email: `${subject}@example.com`, emailVerified: true };
      expect((await attempt()).ok).toBe(true);
      const { accountId } = (await read(() =>
        identities.findBySubject(market, 'google', subject),
      ))!;
      const sessions = await sql.query<{ id: string }>(
        'SELECT id FROM identity.sessions WHERE account_id = $1',
        [accountId],
      );
      const sessionId = sessions.rows[0]!.id as Id<'Session'>;
      const connect = (correlationId: string) => {
        const flowSecret = flowSecrets.issue();
        const { state } = flowSecrets.derive(flowSecret, market, 'facebook', 'link')!;
        const actor = testAuthenticatedActor(market, {
          population: 'customer',
          accountId,
          sessionId,
          sellerId: null,
        });
        return link.execute(testCallContext(market, actor, correlationId), {
          provider: 'facebook',
          code: 'code',
          state,
          flowSecret,
          client: { origin: '10.1.2.0', address: '10.1.2.3', device: null },
        });
      };
      const records = async () =>
        (
          await sql.query(
            `SELECT outcome, population, host(origin) AS address, session_id, correlation_id
             FROM identity.sign_in_records WHERE account_id = $1 AND outcome LIKE 'provider.%'`,
            [accountId],
          )
        ).rows as unknown[];
      person = { ...person, subject: `${subject}-fb` };

      // The unit fails after the record: neither the connection nor the record is kept.
      signInChange.mockRejectedValueOnce(new Error('down'));
      expect(await connect('db-link-failed')).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      expect(await records()).toEqual([]);
      expect(
        await read(() => identities.findBySubject(market, 'facebook', `${subject}-fb`)),
      ).toBeNull();

      const linked = { ok: true, value: { code: 'linked' } };
      expect(await connect('db-link-first')).toEqual(linked);
      // Already connected: nothing new, no second record.
      expect(await connect('db-link-again')).toEqual(linked);
      expect(await records()).toEqual([
        {
          outcome: 'provider.linked',
          population: 'customer',
          address: '10.1.2.3',
          session_id: sessionId,
          correlation_id: 'db-link-first',
        },
      ]);
    });

    it('refuses a second row for the subject or for the account and provider', async () => {
      const subject = `sub-${randomUUID()}`;
      person = { subject, email: `${subject}@example.com`, emailVerified: true };
      expect((await attempt()).ok).toBe(true);
      const row = (await read(() => identities.findBySubject(market, 'google', subject)))!;

      const again = await db.unitOfWork.run(market, () =>
        identities.add(market, { ...row, accountId: randomUUID() as Id<'Account'> }),
      );
      const second = await db.unitOfWork.run(market, () =>
        identities.add(market, { ...row, subject: `${subject}-2` }),
      );

      expect(again).toEqual({ ok: false, error: { code: 'identity.taken' } });
      expect(second).toEqual({ ok: false, error: { code: 'identity.taken' } });
    });

    it('removes the identity, and where the account was created, with the account', async () => {
      const subject = `sub-${randomUUID()}`;
      person = { subject, email: `${subject}@example.com`, emailVerified: true };
      expect((await attempt({ source: 'popup', arm: 'A' })).ok).toBe(true);
      const row = (await read(() => identities.findBySubject(market, 'google', subject)))!;
      const sources = () =>
        sql.query('SELECT source, arm FROM identity.sign_up_sources WHERE account_id = $1', [
          row.accountId,
        ]);
      expect((await sources()).rows).toEqual([{ source: 'popup', arm: 'A' }]);
      // Signing in again is no sign-up: what the first one said stays.
      expect((await attempt({ source: 'cart', arm: 'B' })).ok).toBe(true);
      expect((await sources()).rows).toEqual([{ source: 'popup', arm: 'A' }]);

      await db.unitOfWork.run(market, async () => {
        const account = await accounts.findById(market, row.accountId);
        await accounts.remove(market, account!);
        return ok(undefined);
      });

      const left = await sql.query(
        'SELECT 1 FROM identity.external_identities WHERE market_id = $1 AND subject = $2',
        [market.marketId, subject],
      );
      expect(left.rowCount).toBe(0);
      expect((await sources()).rows).toEqual([]);
    });
  });
});

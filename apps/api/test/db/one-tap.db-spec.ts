import { prismaSessions } from '../support/acting-sessions';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type {
  PasswordHasher,
  PasswordHasherBusy,
  PasswordVerification,
} from '../../src/modules/identity/application/ports/password-hasher';
import type {
  CredentialIdentity,
  SignInProviders,
} from '../../src/modules/identity/application/ports/sign-in-providers';
import { ConfirmOneTapSignUp } from '../../src/modules/identity/application/use-cases/confirm-one-tap-sign-up.use-case';
import { DismissOneTap } from '../../src/modules/identity/application/use-cases/dismiss-one-tap.use-case';
import { SignInWithOneTap } from '../../src/modules/identity/application/use-cases/sign-in-with-one-tap.use-case';
import { IDENTITY_EVENTS } from '../../src/modules/identity/domain/events';
import { MarketConfigIdentityPolicy } from '../../src/modules/identity/infrastructure/market-config-identity-policy';
import { PrismaAccountRepository } from '../../src/modules/identity/infrastructure/prisma-account.repository';
import type { PrismaSessionRepository } from '../../src/modules/identity/infrastructure/sessions/prisma-session.repository';
import { PrismaSignInRecordRepository } from '../../src/modules/identity/infrastructure/sessions/prisma-sign-in-record.repository';
import { RandomSessionTokens } from '../../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { PrismaSignUpSourceRepository } from '../../src/modules/identity/infrastructure/sign-up-sources/prisma-sign-up-source.repository';
import { HmacFlowSecrets } from '../../src/modules/identity/infrastructure/social/hmac-flow-secrets';
import { PrismaExternalIdentityRepository } from '../../src/modules/identity/infrastructure/social/prisma-external-identity.repository';
import { PrismaOneTapTokenRepository } from '../../src/modules/identity/infrastructure/social/prisma-one-tap-token.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { createSecurityEvents } from '../../src/platform/persistence/audit/prisma-security-events';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import { PrismaSubjectKeyStore } from '../../src/platform/persistence/prisma-subject-key-store';
import { LocalKeyWrapper } from '../../src/platform/subject-keys/local-key-wrapper';
import { NodeSubjectKeyService } from '../../src/platform/subject-keys/node-subject-key-service';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { ids } from './outbox-support';
import {
  createPersistence,
  marketOf,
  modelMap,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Google One Tap on PostgreSQL (guest sign-up phase 4), as the application role, for both Market
// fixtures: single use under concurrency, the rollback, the purge and the table's checks. The
// provider and the hasher are stand-ins (the provider adapter is tested on its own).

class StubHasher implements PasswordHasher {
  hash(plain: string): Promise<Result<string, PasswordHasherBusy>> {
    return Promise.resolve(ok(`$argon2id$v=19$m=65536,t=3,p=1$fake$${plain}`));
  }
  verify(): Promise<Result<PasswordVerification, PasswordHasherBusy>> {
    return Promise.resolve(ok({ matches: false, needsRehash: false }));
  }
}

describe('Google One Tap (database integration)', () => {
  const NOW = Temporal.Instant.from('2026-10-19T00:00:00Z');
  const clock = new FixedClock(NOW);
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const flowSecrets = new HmacFlowSecrets();
  const client = { origin: '10.1.2.3', address: '10.1.2.3' };
  let person: CredentialIdentity;
  const providers: SignInProviders = {
    configured: () => ['google'],
    authorizationUrl: () => null,
    exchange: () => Promise.reject(new Error('not used')),
    oneTapClientId: () => 'client-id',
    verifyCredential: () => Promise.resolve(ok(person)),
  };
  let db: Persistence;
  let sql: Client;
  let tokens: PrismaOneTapTokenRepository;
  let sessions: PrismaSessionRepository;
  let signIn: SignInWithOneTap;
  let confirm: ConfirmOneTapSignUp;
  let dismiss: DismissOneTap;

  beforeAll(async () => {
    db = createPersistence();
    const catalogue = new EventCatalogue();
    catalogue.register('identity', IDENTITY_EVENTS);
    catalogue.seal();
    tokens = new PrismaOneTapTokenRepository(db.service);
    sessions = prismaSessions(db.service);
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const deps = {
      unitOfWork: db.unitOfWork,
      accounts: new PrismaAccountRepository(
        db.service,
        new NodeSubjectKeyService(
          new PrismaSubjectKeyStore(db.service, db.unitOfWork),
          new LocalKeyWrapper({ nodeEnv: 'test', nodeEnvExplicit: true }),
          clock,
        ),
      ),
      externalIdentities: new PrismaExternalIdentityRepository(db.service),
      signUpSources: new PrismaSignUpSourceRepository(db.service),
      sessions,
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
      legalTopics: { isOpen: () => Promise.resolve(true) },
      flowSecrets,
      oneTapTokens: tokens,
      policy: new MarketConfigIdentityPolicy(markets),
      clock,
      ids,
    };
    signIn = new SignInWithOneTap(gate, deps);
    confirm = new ConfirmOneTapSignUp(gate, deps);
    dismiss = new DismissOneTap(gate, deps);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  afterEach(() => jest.restoreAllMocks());

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const context = () => testCallContext(market, 'anonymous', `db-one-tap-${randomUUID()}`);
    const newPerson = () => {
      const subject = `sub-${randomUUID()}`;
      person = { subject, email: `${subject}@example.com`, deadFrom: NOW.add({ minutes: 11 }) };
      return subject;
    };
    const press = (flowSecret = flowSecrets.issue()) =>
      signIn.execute(context(), { provider: 'google', credential: 'token', flowSecret, client });
    const ticketOf = async (): Promise<string> => {
      const answer = await press();
      if (!answer.ok || answer.value.code !== 'confirm-needed') throw new Error('no ticket');
      return answer.value.ticket;
    };
    const create = (ticket: string) =>
      confirm.execute(context(), {
        provider: 'google',
        ticket,
        client,
        signUpSource: { source: 'other', arm: null },
      });
    const rows = async (purpose: string) =>
      (
        await sql.query<{ subject: string | null; email: string | null; token_hash: Buffer }>(
          `SELECT subject, email, token_hash FROM identity.one_tap_tokens
           WHERE market_id = $1 AND purpose = $2`,
          [market.marketId, purpose],
        )
      ).rows;
    const accountsOf = async (subject: string) =>
      (
        await sql.query(
          'SELECT account_id FROM identity.external_identities WHERE market_id = $1 AND subject = $2',
          [market.marketId, subject],
        )
      ).rowCount;

    beforeEach(() => sql.query('DELETE FROM identity.one_tap_tokens'));

    it('gives one answer per credential, also to requests at the same moment', async () => {
      newPerson();
      const flowSecret = flowSecrets.issue();

      const answers = await Promise.all([1, 2, 3, 4].map(() => press(flowSecret)));

      expect(answers.filter((a) => a.ok)).toHaveLength(1);
      for (const refused of answers.filter((a) => !a.ok)) {
        expect(refused).toEqual({ ok: false, error: { code: 'credential.used' } });
      }
      expect(await rows('nonce')).toHaveLength(1);
      expect(await rows('ticket')).toHaveLength(1);
    });

    it('stores hashes only, and nothing about the person beside a nonce', async () => {
      const subject = newPerson();
      const ticket = await ticketOf();

      expect(await rows('nonce')).toEqual([
        expect.objectContaining({ subject: null, email: null }),
      ]);
      const [row] = await rows('ticket');
      expect(row).toMatchObject({ subject, email: `${subject}@example.com` });
      expect(Buffer.from(ticket, 'base64url').equals(row!.token_hash)).toBe(false);
      expect(await accountsOf(subject)).toBe(0);
    });

    it('creates one account for two presses at the same moment', async () => {
      const subject = newPerson();
      const ticket = await ticketOf();

      const answers = await Promise.all([create(ticket), create(ticket)]);

      expect(answers.filter((a) => a.ok)).toEqual([
        expect.objectContaining({
          value: expect.objectContaining({ code: 'signed-in', created: true }) as object,
        }),
      ]);
      expect(answers.find((a) => !a.ok)).toEqual({ ok: false, error: { code: 'ticket.expired' } });
      expect(await accountsOf(subject)).toBe(1);
      expect(await rows('ticket')).toHaveLength(0);
      expect(await press()).toMatchObject({ ok: true, value: { code: 'signed-in' } });
    });

    it('creates one account for two tickets of the same person at the same moment', async () => {
      const subject = newPerson();
      const tickets = [await ticketOf(), await ticketOf()];

      const answers = await Promise.all(tickets.map(create));

      const created = answers.map((a) => a.ok && a.value.code === 'signed-in' && a.value.created);
      expect(created.sort()).toEqual([false, true]);
      expect(answers.every((a) => a.ok)).toBe(true);
      expect(await accountsOf(subject)).toBe(1);
    });

    it('leaves the credential and the ticket usable when the unit fails', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      newPerson();
      const flowSecret = flowSecrets.issue();
      jest.spyOn(tokens, 'addTicket').mockRejectedValueOnce(new Error('connection lost'));
      const unavailable = { ok: false, error: { code: 'access.unavailable' } };
      expect(await press(flowSecret)).toEqual(unavailable);
      expect(await rows('nonce')).toHaveLength(0);
      const again = await press(flowSecret);
      if (!again.ok || again.value.code !== 'confirm-needed') throw new Error('no ticket');

      jest.spyOn(sessions, 'add').mockRejectedValueOnce(new Error('connection lost'));
      expect(await create(again.value.ticket)).toEqual(unavailable);
      expect(await rows('ticket')).toHaveLength(1);
      expect(await create(again.value.ticket)).toMatchObject({ value: { created: true } });
    });

    it('refuses a ticket after ten minutes, after "Not now", and in another Market', async () => {
      newPerson();
      const late = await ticketOf();
      const expired = { ok: false, error: { code: 'ticket.expired' } };
      clock.set(NOW.add({ minutes: 10 }));
      expect(await create(late)).toEqual(expired);
      clock.set(NOW);

      const other = testCallContext(
        marketOf(otherMarketOf(code)),
        'anonymous',
        `db-${randomUUID()}`,
      );
      expect(await confirm.execute(other, { provider: 'google', ticket: late, client })).toEqual(
        expired,
      );

      expect((await dismiss.execute(context(), { provider: 'google', ticket: late })).ok).toBe(
        true,
      );
      expect(await rows('ticket')).toHaveLength(0);
      expect(await create(late)).toEqual(expired);
    });

    it('purges what is past its time, in its own Market only', async () => {
      newPerson();
      await ticketOf();
      const purge = async (at: Temporal.Instant, on = market) => {
        const purged = await db.unitOfWork.run(on, async () =>
          ok(await tokens.purgeExpired(on, at)),
        );
        return purged.ok ? purged.value : null;
      };
      expect(await purge(NOW.add({ minutes: 9 }))).toBe(0);
      expect(await purge(NOW.add({ hours: 1 }), marketOf(otherMarketOf(code)))).toBe(0);
      // The ticket is over; the nonce stays until its credential is too old everywhere.
      expect(await purge(NOW.add({ seconds: 630 }))).toBe(1);
      expect(await rows('nonce')).toHaveLength(1);
      expect(await purge(NOW.add({ hours: 1 }))).toBe(1);
    });

    it('refuses a malformed row, and any change of a row', async () => {
      const good = {
        market_id: market.marketId as string,
        tenant_id: market.tenantId as string,
        purpose: 'ticket',
        token_hash: Buffer.alloc(32, 1),
        provider: 'google',
        subject: 'sub-1' as string | null,
        email: 'a@example.com' as string | null,
        expires_at: '2026-10-19T00:10:00Z',
        created_at: '2026-10-19T00:00:00Z',
      };
      const insert = (change: object) => {
        const row = { ...good, ...change };
        return sql.query(
          `INSERT INTO identity.one_tap_tokens (${Object.keys(row).join(', ')})
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          Object.values(row),
        );
      };
      const bad: [object, string][] = [
        [{ market_id: 'au' }, 'market_id'],
        [{ tenant_id: 'X' }, 'tenant_id'],
        [{ purpose: 'other', subject: null, email: null }, 'purpose'],
        [{ token_hash: Buffer.alloc(31) }, 'token_hash'],
        [{ provider: 'facebook' }, 'provider'],
        [{ purpose: 'nonce' }, 'person'],
        [{ purpose: 'nonce', subject: null }, 'person'],
        [{ email: null }, 'person'],
        [{ subject: null }, 'person'],
        [{ subject: 'a b' }, 'subject'],
        [{ email: 'a' }, 'email'],
        [{ expires_at: good.created_at }, 'expires_at'],
      ];
      for (const [change, name] of bad) {
        await expect(insert(change)).rejects.toMatchObject({
          constraint: `one_tap_tokens_${name}_check`,
        });
      }
      await insert({});
      await expect(insert({})).rejects.toMatchObject({ constraint: 'one_tap_tokens_pkey' });
      await expect(
        sql.query("UPDATE identity.one_tap_tokens SET expires_at = now() + interval '1 day'"),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });
});

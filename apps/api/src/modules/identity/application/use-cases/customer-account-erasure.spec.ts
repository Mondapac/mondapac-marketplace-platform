import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { fakeHashOf, IdentityFakes } from '../../../../../test/support/identity-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import type { AccessDecision, AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import { openSession } from '../../domain/session';
import { CustomerAccountExists } from './customer-account-exists.use-case';
import { EndAllCustomerSessions } from './end-all-customer-sessions.use-case';
import { EndOtherCustomerSessions } from './end-other-customer-sessions.use-case';
import { EraseCustomerAccount } from './erase-customer-account.use-case';
import { CustomerAccountReturned } from './customer-account-returned.use-case';
import { OwnAccountReturned } from './own-account-returned.use-case';

// Customers package 5b on identity's side: a customer ends their other sessions, and the deletion
// job erases the account (key destroyed, row and sessions gone), on both Market fixtures.

const START = Temporal.Instant.from('2026-10-26T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const CUSTOMER = id<'Account'>(0xc1);
const OTHER_CUSTOMER = id<'Account'>(0xc2);
const ADMIN = id<'Account'>(0xa1);
const CURRENT = id<'Session'>(0xa001);
const LAPTOP = id<'Session'>(0xa002);
const PHONE = id<'Session'>(0xa003);
const OTHERS = id<'Session'>(0xa004);
const REQUEST = id<'AccountDeletionRequest'>(0xd1);
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 12 * 3600 };
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const allow: AuthorisationCheck = {
  check: (): Promise<AccessDecision> => Promise.resolve({ allowed: true }),
};

describe.each(TEST_MARKETS)(
  'customer account deletion on the identity side in market %s',
  (code) => {
    const market = testMarketContext(code, PLATFORM_TENANT_ID);
    const gate = createUseCaseGate(markets, allow);
    let fakes: IdentityFakes;

    function seedAccount(accountId: Id<'Account'>, population: 'admin' | 'customer') {
      fakes.seedAccount({
        id: accountId,
        marketId: market.marketId,
        population,
        email: { typed: `${accountId}@example.com`, normalized: `${accountId}@example.com` },
        displayName: population === 'customer' ? null : 'Amina Rahman',
        status: 'active',
        emailVerifiedAt: START.subtract({ hours: 48 }),
        existingAccountNoticeAt: null,
        signedUpAt: START.subtract({ hours: 49 }),
        createdAt: START.subtract({ hours: 49 }),
        version: 3,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START.subtract({ hours: 49 }) },
      });
    }
    function seedSession(sessionId: Id<'Session'>, accountId: Id<'Account'>) {
      const opened = openSession({
        id: sessionId,
        marketId: market.marketId,
        accountId,
        population: 'customer',
        sellerId: null,
        transport: 'cookie',
        device: null,
        lifetime: LIFETIME,
        now: START.subtract({ minutes: 10 }),
      });
      void fakes.sessionRepository.add(
        market,
        { ...opened, lastSeenAt: START },
        new Uint8Array(32).fill(Number.parseInt(sessionId.slice(-2), 16)),
      );
    }
    const deps = () => ({
      unitOfWork: fakes.unitOfWork,
      accounts: fakes.accountRepository,
      sessions: fakes.sessionRepository,
      audit: fakes.audit,
      emailMarks: fakes.emailMarks,
      retention: fakes.retention,
      clock: new FixedClock(START),
    });
    const customer = (accountId = CUSTOMER, sessionId = CURRENT) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'customer',
          accountId,
          sessionId,
          sellerId: null,
        }),
      );
    const system = () => testCallContext(market, 'system', 'erasure-system-abcd');
    const live = (sessionId: Id<'Session'>) =>
      fakes.sessions.get(sessionId)?.session.revokedAt === null;

    beforeEach(() => {
      fakes = new IdentityFakes();
      seedAccount(CUSTOMER, 'customer');
      seedAccount(OTHER_CUSTOMER, 'customer');
      seedAccount(ADMIN, 'admin');
      seedSession(CURRENT, CUSTOMER);
      seedSession(LAPTOP, CUSTOMER);
      seedSession(PHONE, CUSTOMER);
      seedSession(OTHERS, OTHER_CUSTOMER);
    });

    describe('EndOtherCustomerSessions', () => {
      it('ends every other session of the own account and keeps the calling one', async () => {
        const ended = await new EndOtherCustomerSessions(gate, deps()).execute(customer(), {});
        expect(ended).toEqual({
          ok: true,
          value: { code: 'other-sessions-ended', revokedSessions: 2 },
        });
        expect(live(CURRENT)).toBe(true);
        expect(live(LAPTOP)).toBe(false);
        expect(live(PHONE)).toBe(false);
        // Another customer's session is untouched.
        expect(live(OTHERS)).toBe(true);
        expect(fakes.audits.map((a) => a.action)).toEqual([
          'identity.account.other-sessions-signed-out',
        ]);
        // The credential lock was taken first, as every session revocation does.
        expect(fakes.credentialLocks).toEqual([CUSTOMER]);
      });

      it('answers zero when the calling session is the only one', async () => {
        await new EndOtherCustomerSessions(gate, deps()).execute(customer(), {});
        const again = await new EndOtherCustomerSessions(gate, deps()).execute(customer(), {});
        expect(again).toEqual({
          ok: true,
          value: { code: 'other-sessions-ended', revokedSessions: 0 },
        });
      });

      it('refuses a session that is not live, and every non-customer', async () => {
        const gone = id<'Session'>(0xa0ff);
        expect(
          await new EndOtherCustomerSessions(gate, deps()).execute(customer(CUSTOMER, gone), {}),
        ).toEqual({ ok: false, error: { code: 'session.invalid' } });
        expect(live(LAPTOP)).toBe(true);
        const admin = testCallContext(
          market,
          testAuthenticatedActor(market, {
            population: 'admin',
            accountId: ADMIN,
            sessionId: CURRENT,
            sellerId: null,
          }),
        );
        expect(await new EndOtherCustomerSessions(gate, deps()).execute(admin, {})).toEqual({
          ok: false,
          error: { code: 'access.denied' },
        });
      });
    });

    describe('EndAllCustomerSessions', () => {
      it('ends every session of the account, the calling one too, and no other account', async () => {
        const ended = await new EndAllCustomerSessions(gate, deps()).execute(system(), {
          accountId: CUSTOMER,
          requestId: REQUEST,
        });
        expect(ended).toEqual({ ok: true, value: { code: 'sessions-ended', revokedSessions: 3 } });
        expect(fakes.audits).toHaveLength(1);
        expect(fakes.audits[0]).toMatchObject({
          action: 'identity.account.sessions-ended-for-erasure',
          targetId: CUSTOMER,
          actor: 'system',
          after: { requestId: REQUEST, revokedSessions: 3 },
        });
        expect(live(CURRENT)).toBe(false);
        expect(live(LAPTOP)).toBe(false);
        expect(live(PHONE)).toBe(false);
        expect(live(OTHERS)).toBe(true);
        // The credential lock was taken first.
        expect(fakes.credentialLocks).toEqual([CUSTOMER]);
        const again = await new EndAllCustomerSessions(gate, deps()).execute(system(), {
          accountId: CUSTOMER,
          requestId: REQUEST,
        });
        expect(again).toEqual({ ok: true, value: { code: 'sessions-ended', revokedSessions: 0 } });
      });

      it('ends nothing for an account that is gone or is not a customer', async () => {
        seedSession(id<'Session'>(0xa0a1), ADMIN);
        const gone = await new EndAllCustomerSessions(gate, deps()).execute(system(), {
          accountId: id<'Account'>(0xc9),
          requestId: REQUEST,
        });
        expect(gone).toEqual({ ok: true, value: { code: 'sessions-ended', revokedSessions: 0 } });
        const admin = await new EndAllCustomerSessions(gate, deps()).execute(system(), {
          accountId: ADMIN,
          requestId: REQUEST,
        });
        expect(admin).toEqual({ ok: true, value: { code: 'sessions-ended', revokedSessions: 0 } });
        expect(live(id<'Session'>(0xa0a1))).toBe(true);
      });

      it('is for the system actor only', async () => {
        const refused = await new EndAllCustomerSessions(gate, deps()).execute(customer(), {
          accountId: CUSTOMER,
          requestId: REQUEST,
        });
        expect(refused.ok).toBe(false);
        expect(live(LAPTOP)).toBe(true);
      });
    });

    describe('CustomerAccountExists', () => {
      it('says whether a customer account is there, and nothing else', async () => {
        const read = (accountId: Id<'Account'>) =>
          new CustomerAccountExists(gate, deps()).execute(system(), { accountId });
        expect(await read(CUSTOMER)).toEqual({ ok: true, value: { exists: true } });
        expect(await read(ADMIN)).toEqual({ ok: true, value: { exists: false } });
        expect(await read(id<'Account'>(0xc9))).toEqual({ ok: true, value: { exists: false } });
        await new EraseCustomerAccount(gate, deps()).execute(system(), {
          accountId: CUSTOMER,
          requestId: REQUEST,
        });
        expect(await read(CUSTOMER)).toEqual({ ok: true, value: { exists: false } });
        expect(
          (
            await new CustomerAccountExists(gate, deps()).execute(customer(), {
              accountId: CUSTOMER,
            })
          ).ok,
        ).toBe(false);
      });
    });

    describe('EraseCustomerAccount', () => {
      it('destroys the key, deletes the account and its sessions, and audits the id only', async () => {
        const erased = await new EraseCustomerAccount(gate, deps()).execute(system(), {
          accountId: CUSTOMER,
          requestId: REQUEST,
        });
        expect(erased).toEqual({ ok: true, value: { code: 'erased' } });
        expect(fakes.subjectKeys.get(CUSTOMER)).toBe('destroyed');
        expect(fakes.accounts.has(CUSTOMER)).toBe(false);
        expect([...fakes.sessions.keys()]).toEqual([OTHERS]);
        expect(fakes.accounts.has(OTHER_CUSTOMER)).toBe(true);
        expect(fakes.subjectKeys.get(OTHER_CUSTOMER)).not.toBe('destroyed');
        expect(fakes.audits).toHaveLength(1);
        expect(fakes.audits[0]).toMatchObject({
          action: 'identity.account.erased',
          targetId: CUSTOMER,
          actor: 'system',
          after: { requestId: REQUEST },
        });
      });

      it('is safe to call twice: already erased, nothing more audited', async () => {
        await new EraseCustomerAccount(gate, deps()).execute(system(), {
          accountId: CUSTOMER,
          requestId: REQUEST,
        });
        const again = await new EraseCustomerAccount(gate, deps()).execute(system(), {
          accountId: CUSTOMER,
          requestId: REQUEST,
        });
        expect(again).toEqual({ ok: true, value: { code: 'already-erased' } });
        expect(fakes.audits).toHaveLength(1);
      });

      it('refuses an admin account and changes nothing', async () => {
        const refused = await new EraseCustomerAccount(gate, deps()).execute(system(), {
          accountId: ADMIN,
          requestId: REQUEST,
        });
        expect(refused).toEqual({ ok: false, error: { code: 'access.denied' } });
        expect(fakes.accounts.has(ADMIN)).toBe(true);
        expect(fakes.subjectKeys.get(ADMIN)).not.toBe('destroyed');
      });

      it('waits while the period of the marks cannot be read, and goes on without one or on hold', async () => {
        const erase = (accountId: Id<'Account'>) =>
          new EraseCustomerAccount(gate, deps()).execute(system(), {
            accountId,
            requestId: REQUEST,
          });
        fakes.retention.down = true;
        expect(await erase(CUSTOMER)).toEqual({ ok: false, error: { code: 'access.unavailable' } });
        expect(fakes.accounts.has(CUSTOMER)).toBe(true);
        expect(fakes.emailMarkRows).toEqual([]);
        expect(fakes.audits).toEqual([]);
        fakes.retention.down = false;
        // A hold keeps the marks that exist; a new one gets its normal end.
        fakes.retention.held.add('email-mark');
        expect((await erase(CUSTOMER)).ok).toBe(true);
        expect(fakes.emailMarkRows).toHaveLength(1);
        expect(fakes.emailMarkRows[0]!.expiresAt!.epochMilliseconds).toBeGreaterThan(
          START.epochMilliseconds,
        );
        fakes.retention.values['email-mark'] = null;
        expect((await erase(OTHER_CUSTOMER)).ok).toBe(true);
        expect(fakes.emailMarkRows).toHaveLength(1);
      });

      it('is for the system actor only', async () => {
        const refused = await new EraseCustomerAccount(gate, deps()).execute(customer(), {
          accountId: CUSTOMER,
          requestId: REQUEST,
        });
        expect(refused.ok).toBe(false);
        expect(fakes.accounts.has(CUSTOMER)).toBe(true);
      });
    });

    describe('the mark of an erased address (marketing 3.2, R22)', () => {
      const RETURNED = id<'Account'>(0xc7);
      const address = (accountId: Id<'Account'>) => `${accountId}@example.com`;
      const erase = (accountId: Id<'Account'>, emailMarks = fakes.emailMarks) =>
        new EraseCustomerAccount(gate, { ...deps(), emailMarks }).execute(system(), {
          accountId,
          requestId: REQUEST,
        });
      const returned = (context = customer(RETURNED), now = START, emailMarks = fakes.emailMarks) =>
        new OwnAccountReturned(gate, {
          ...deps(),
          emailMarks,
          clock: new FixedClock(now),
        }).execute(context, {});
      /** The same person signs up again. */
      const signUpAs = (email: string) => {
        seedAccount(RETURNED, 'customer');
        const state = fakes.accounts.get(RETURNED)!;
        fakes.accounts.set(RETURNED, { ...state, email: { typed: email, normalized: email } });
      };
      const yes = { ok: true, value: true };
      const no = { ok: true, value: false };
      const unknown = { ok: false, error: { code: 'access.unavailable' } };

      it('recognises the address for the retention, then forgets it', async () => {
        signUpAs(address(CUSTOMER));
        expect(await returned()).toEqual(no);
        await erase(CUSTOMER);
        expect(await returned()).toEqual(yes);
        expect(await returned(customer(OTHER_CUSTOMER))).toEqual(no);
        // The row names nobody and holds no address.
        expect(fakes.emailMarkRows).toHaveLength(1);
        expect(fakes.emailMarkRows[0]!.accountId).toBeNull();
        expect(JSON.stringify(fakes.emailMarkRows)).not.toContain(CUSTOMER);

        // 730 days after 26 October 2026 is in October 2028: the month's start, so no instant of the
        // erasure is kept.
        const end = Temporal.Instant.from('2028-10-01T00:00:00Z');
        expect(fakes.emailMarkRows[0]!.expiresAt).toEqual(end);
        expect(await returned(customer(RETURNED), end)).toEqual(no);
        expect(await fakes.emailMarks.purgeExpired(market, end.subtract({ hours: 1 }))).toBe(0);
        expect(await fakes.emailMarks.purgeExpired(market, end)).toBe(1);
      });

      it('tells a job the same of one customer, and nobody else', async () => {
        const asked = (context: CallContext, accountId = RETURNED) =>
          new CustomerAccountReturned(gate, {
            ...deps(),
            emailMarks: fakes.emailMarks,
            clock: new FixedClock(START),
          }).execute(context, { accountId });
        signUpAs(address(CUSTOMER));
        expect(await asked(system())).toEqual(no);
        await erase(CUSTOMER);
        expect(await asked(system())).toEqual(yes);
        expect(await asked(system(), CUSTOMER)).toEqual(unknown);
        expect(await asked(customer(RETURNED))).toMatchObject({ error: { code: 'access.denied' } });
      });

      it('recognises a former address, of the erased account or of the new one', async () => {
        await fakes.emailMarks.keepFormer(market, CUSTOMER, 'before@example.com');
        signUpAs('before@example.com');
        // An address somebody gave up says nothing while their account lives.
        expect(await returned()).toEqual(no);
        await erase(CUSTOMER);
        expect(await returned()).toEqual(yes);
        // Changing the address of the new account does not help.
        await fakes.emailMarks.keepFormer(market, RETURNED, 'before@example.com');
        signUpAs('after@example.com');
        expect(await returned()).toEqual(yes);
      });

      it('leaves no mark of an address nobody confirmed', async () => {
        fakes.accounts.set(CUSTOMER, { ...fakes.accounts.get(CUSTOMER)!, emailVerifiedAt: null });
        expect((await erase(CUSTOMER)).ok).toBe(true);
        expect(fakes.emailMarkRows).toHaveLength(0);
      });

      it('erases without a key, and tells nothing once the key of a mark is gone', async () => {
        const K1 = 'email-mark-test-key-0123456789abcdef';
        const K2 = 'email-mark-next-key-0123456789abcdef';
        expect((await erase(OTHER_CUSTOMER, fakes.emailMarksWith({}, null))).ok).toBe(true);
        expect(fakes.emailMarkRows).toHaveLength(0);

        await erase(CUSTOMER);
        signUpAs(address(CUSTOMER));
        // A rotation keeps the older key: the mark is still found.
        const rotated = fakes.emailMarksWith({ 1: K1, 2: K2 }, 2);
        expect(await returned(customer(RETURNED), START, rotated)).toEqual(yes);
        const dropped = fakes.emailMarksWith({ 2: K2 }, 2);
        expect(await returned(customer(RETURNED), START, dropped)).toEqual(unknown);
        expect(await returned(customer(RETURNED), START, fakes.emailMarksWith({}, null))).toEqual(
          unknown,
        );
      });

      it('deletes a former address’s mark whose key is gone, so nobody else loses a reward', async () => {
        await fakes.emailMarks.keepFormer(market, CUSTOMER, 'before@example.com');
        const next = fakes.emailMarksWith({ 2: 'email-mark-next-key-0123456789abcdef' }, 2);
        await erase(CUSTOMER, next);
        expect(fakes.emailMarkRows.map((row) => row.mark.keyVersion)).toEqual([2]);
        expect(await returned(customer(OTHER_CUSTOMER), START, next)).toEqual(no);
      });

      it('answers a customer about themselves only', async () => {
        const denied = { ok: false, error: { code: 'access.denied' } };
        const admin = testAuthenticatedActor(market, {
          population: 'admin',
          accountId: ADMIN,
          sessionId: CURRENT,
          sellerId: null,
        });
        expect(await returned(testCallContext(market, admin))).toEqual(denied);
        expect(await returned(customer(id<'Account'>(0xc9)))).toEqual(unknown);
      });
    });
  },
);

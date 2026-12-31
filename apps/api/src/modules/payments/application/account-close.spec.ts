import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { SubjectStepUp } from '../../../../test/support/certification-registry-fakes';
import { FakeAccountSellerNames } from '../../../../test/support/payments-account-list-fakes';
import {
  ACCOUNT,
  buildTransferHarness,
  SELLER,
  T0,
} from '../../../../test/support/transfer-harness';
import {
  PAYMENTS_CONNECTED_ACCOUNT_CLOSE,
  PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE,
} from '../contracts/permissions';
import type { AccountFollowUpDependencies } from './account-follow-up-flow';
import type { AccountEventType } from './ports/stripe-event-inbox';
import { CheckConnectedAccount } from './use-cases/check-connected-account.use-case';
import { CloseConnectedAccount } from './use-cases/close-connected-account.use-case';
import { ConnectPayoutAccount } from './use-cases/connect-payout-account.use-case';
import { ReportPayoutAccountChange } from './use-cases/report-payout-account-change.use-case';
import { ResolvePayoutAccountReport } from './use-cases/resolve-payout-account-change-report.use-case';
import { ViewPayoutAccount } from './use-cases/view-payout-account.use-case';

// Condition HP-3 in memory on both Market fixtures: an admin closes a payout account with a code, only
// an empty one; "Check now" finds one that was closed elsewhere; the owner connects a new one, not while
// a report is open; and the first bank account of the new one waits, pauses and is announced.

const CODE = '123456';
const NEW_ACCOUNT = 'acct_test_0002';
const NEW_BANK = 'ba_test_new';
const PERSON = '01990000-0000-7000-8000-0000000000c1' as Id<'Account'>;
const CLOSE = PAYMENTS_CONNECTED_ACCOUNT_CLOSE.key;
const UNAVAILABLE = err({ code: 'payment.provider-unavailable' as const });
const REFUSED = err({ code: 'payment.provider-rejected' as const });

describe.each(['AU', 'ZZ'] as const)('closing a payout account in market %s', (code) => {
  let h: ReturnType<typeof buildTransferHarness>;
  let stepUp: SubjectStepUp;
  let events: number;
  beforeEach(async () => {
    h = buildTransferHarness(code);
    stepUp = new SubjectStepUp();
    events = 0;
    await h.ready();
    h.connect.closureAnswer = ok(closure(false));
  });

  /** As Stripe answers: the metadata of a closed account is gone. */
  const closure = (closed: boolean, sellerId: string | null = closed ? null : SELLER) => ({
    closed,
    metadataMarketId: sellerId === null ? null : code,
    metadataSellerId: sellerId,
  });
  const actor = (population: 'seller' | 'admin', actingAs = false): CallContext =>
    testCallContext(
      h.market,
      testAuthenticatedActor(h.market, {
        population,
        accountId: PERSON,
        sessionId: '01990000-0000-7000-8000-0000000000d1' as Id<'Session'>,
        sellerId: population === 'seller' ? (SELLER as Id<'Seller'>) : null,
        ...(actingAs
          ? {
              actingAs: {
                adminAccountId: '01990000-0000-7000-8000-0000000000c9' as Id<'Account'>,
              },
            }
          : {}),
      } as never),
    );
  const adminDeps = () => ({ ...h.deps, stepUp, sellerNames: new FakeAccountSellerNames() });
  const close = (context = actor('admin'), sellerId: unknown = SELLER) =>
    new CloseConnectedAccount(h.gate, adminDeps()).execute(context, { sellerId });
  const proven = () => stepUp.give(CLOSE, `${SELLER}:close`);
  const check = () =>
    new CheckConnectedAccount(h.gate, {
      ...adminDeps(),
      limits: { take: () => Promise.resolve(null) },
    } as unknown as AccountFollowUpDependencies).execute(actor('admin'), { sellerId: SELLER });
  const connect = (given: unknown = CODE) =>
    new ConnectPayoutAccount(h.gate, h.deps).execute(actor('seller'), { code: given });
  const view = () => new ViewPayoutAccount(h.gate, h.deps).execute(actor('seller'), {});
  const report = (changeId: string) =>
    new ReportPayoutAccountChange(h.gate, h.deps).execute(actor('seller'), {
      changeId,
      code: CODE,
    });
  const event = async (type: AccountEventType, objectId = NEW_ACCOUNT) => {
    const eventId = `evt_test_${(events += 1)}`;
    await h.inbox.record(h.market, { eventId, type, objectId, receivedAt: h.clock.now() });
    await h.useCases.apply.execute(h.system, {});
    return h.inbox.rows.get(`${code}/${eventId}`)!.outcome;
  };
  const row = () => h.accounts.rows.get(h.accountKey)!;
  const kinds = () => h.accounts.changes.map((c) => c.kind);
  const mails = () =>
    h.outbox.events.filter((e) => e.type === 'payments.payout-account-changed.v1').length;
  const audited = () => h.audit.rows.map((r) => r.action);
  const alerts = () => h.securityEvents.events.map((e) => e.payload);
  const later = (hours: number) => h.clock.set(h.clock.now().add({ hours }));
  const newBank = (fields = {}) =>
    ok(h.accountSnapshot({ id: NEW_ACCOUNT, defaultExternalAccountId: NEW_BANK, ...fields }));

  describe('the admin', () => {
    it('closes it with a code for this seller, once, and the owner is told', async () => {
      expect(await close()).toEqual(
        err({ code: 'second-factor.required', actionKey: CLOSE, subject: `${SELLER}:close` }),
      );
      expect(h.connect.closes).toEqual([]);
      proven();
      expect(await close()).toMatchObject(
        ok({ status: 'rejected', closedAt: T0, closable: false, accountNumber: 1 }),
      );
      expect(h.connect.closes).toEqual([ACCOUNT]);
      expect(h.accounts.changes).toMatchObject([
        { kind: 'closed', detectedBy: 'live-check', sourceEventId: null },
      ]);
      expect(mails()).toBe(1);
      expect(audited()).toEqual([
        'payments.connected-account.close-requested',
        'payments.payout-change.recorded',
        'payments.connected-account.closed',
      ]);
      expect(alerts()).toEqual([{ kind: 'payout-account-closed' }]);
      // Stripe's own event about it is no second change.
      h.connect.readAnswer = REFUSED;
      expect(await event('account.application.deauthorized', ACCOUNT)).toBe('account-updated');
      expect(kinds()).toEqual(['closed']);
      proven();
      expect(await close()).toEqual(err({ code: 'payments.connected-account.already-closed' }));
      expect(h.connect.closes).toHaveLength(1);
    });

    it.each([
      ['money is in it', () => (h.connect.balanceAnswer = ok(true)), 0],
      ['Stripe finds money', () => (h.connect.closeAnswer = err({ code: 'balance-remaining' })), 1],
    ])('does not close it while %s', async (_name, stripe, calls) => {
      stripe();
      proven();
      expect(await close()).toEqual(err({ code: 'payments.connected-account.balance-remaining' }));
      expect(h.connect.closes).toHaveLength(calls);
      expect(row()).toMatchObject({ status: 'enabled', closedAt: null });
      // Who asked is on record all the same.
      expect(audited()).toEqual(['payments.connected-account.close-requested']);
    });

    it.each([
      ['no answer about the account', () => (h.connect.closureAnswer = UNAVAILABLE)],
      ['an account the key cannot see', () => (h.connect.closureAnswer = REFUSED)],
      [
        "another seller's account",
        () => (h.connect.closureAnswer = ok(closure(true, '01990000-0000-7000-8000-0000000000b2'))),
      ],
      ['no answer about the money', () => (h.connect.balanceAnswer = UNAVAILABLE)],
      ['a close that failed', () => (h.connect.closeAnswer = UNAVAILABLE)],
    ])('stores nothing on %s', async (_name, stripe) => {
      stripe();
      proven();
      expect(await close()).toEqual(UNAVAILABLE);
      expect(row()).toMatchObject({ status: 'enabled', closedAt: null });
      expect(kinds()).toEqual([]);
    });

    it('believes Stripe when the answer to the close was lost', async () => {
      h.connect.closeAnswer = UNAVAILABLE;
      h.connect.onClose = () => (h.connect.closureAnswer = ok(closure(true)));
      proven();
      expect(await close()).toMatchObject(ok({ closedAt: T0 }));
    });

    it('only stores an account that is closed already, also one Stripe had rejected before', async () => {
      h.accounts.rows.set(h.accountKey, { ...row(), status: 'rejected' });
      h.connect.closureAnswer = ok(closure(true));
      proven();
      expect(await close()).toMatchObject(ok({ closedAt: T0 }));
      expect(h.connect.closes).toEqual([]);
      // The end of the account was announced when Stripe rejected it.
      expect(kinds()).toEqual([]);
      expect(audited()).toEqual([
        'payments.connected-account.close-requested',
        'payments.connected-account.closed',
      ]);
    });

    it('is a platform admin, about a seller with an account', async () => {
      expect(await close(actor('seller'))).toEqual(err({ code: 'access.denied' }));
      expect(await close(actor('admin'), 'x')).toMatchObject(err({ code: 'validation.failed' }));
      expect(await close(actor('admin'), '01990000-0000-7000-8000-0000000000ff')).toEqual(
        err({ code: 'payments.connected-account.not-started' }),
      );
    });
  });

  describe('"Check now"', () => {
    beforeEach(() => {
      h.connect.readAnswer = REFUSED;
    });

    it('finds an account that was closed somewhere else', async () => {
      h.connect.closureAnswer = ok(closure(true));
      expect(await check()).toMatchObject(
        ok({ outcome: 'checked', bankCompared: false, account: { closedAt: T0 } }),
      );
      expect(kinds()).toEqual(['closed']);
      expect(mails()).toBe(1);
      // Nothing is left to read afterwards.
      const reads = h.connect.reads.length;
      later(1);
      expect(await check()).toMatchObject(ok({ outcome: 'recent' }));
      expect(h.connect.reads).toHaveLength(reads);
      expect(mails()).toBe(1);
    });

    it('proves nothing by a refused read alone', async () => {
      expect(await check()).toEqual(UNAVAILABLE);
      h.connect.closureAnswer = REFUSED;
      expect(await check()).toEqual(UNAVAILABLE);
      h.connect.closureAnswer = ok(closure(true, '01990000-0000-7000-8000-0000000000b2'));
      expect(await check()).toEqual(UNAVAILABLE);
      expect(row()).toMatchObject({ status: 'enabled', closedAt: null });
    });
  });

  describe('the new account', () => {
    const closed = async () => {
      proven();
      expect((await close()).ok).toBe(true);
      h.connect.createAnswer = ok({ accountRef: NEW_ACCOUNT });
    };

    it('takes the place of the closed one, with its own key at Stripe', async () => {
      expect(await view()).toMatchObject(ok({ replacement: null }));
      await closed();
      expect(await view()).toMatchObject(ok({ status: 'rejected', replacement: 'available' }));
      const paused = row().payoutsPausedUntil;
      expect(await connect()).toMatchObject(ok({ status: 'not-started', replacement: null }));
      expect(h.connect.creates.at(-1)!.idempotencyKey).toBe(
        `connected-account:${code}:${SELLER}:2`,
      );
      expect(row()).toMatchObject({
        accountRef: NEW_ACCOUNT,
        accountSeq: 2,
        closedAt: null,
        firstBankPending: true,
        externalAccountHmac: null,
      });
      expect(row().payoutsPausedUntil).toEqual(paused);
      expect(h.accounts.replaced).toMatchObject([{ accountRef: ACCOUNT, by: PERSON }]);
      expect(h.audit.rows.slice(-2)).toMatchObject([
        { action: 'payments.connected-account.replaced', after: { accountNumber: 2 } },
        { action: 'payments.payout-page.requested', after: { accountCreated: true } },
      ]);
      // A second click opens the page of the same account.
      expect((await connect()).ok).toBe(true);
      expect(h.accounts.replaced).toHaveLength(1);
      expect(h.connect.creates).toHaveLength(1);
    });

    it('needs the code of the owner, and is not for an account Stripe only rejected', async () => {
      await closed();
      expect(await connect('000000')).toEqual(err({ code: 'second-factor.invalid' }));
      expect(h.accounts.replaced).toEqual([]);
      h.accounts.rows.set(h.accountKey, { ...row(), closedAt: null });
      expect(await connect()).toEqual(err({ code: 'payments.payout-account.rejected' }));
      expect(h.accounts.replaced).toEqual([]);
    });

    it('waits until an open report is settled, and no code is spent before', async () => {
      await closed();
      const changeId = h.accounts.changes.at(-1)!.id;
      expect((await report(changeId)).ok).toBe(true);
      expect(await view()).toMatchObject(ok({ replacement: 'under-review' }));
      const checks = (h.deps.identity as unknown as { checks: string[] }).checks.length;
      expect(await connect()).toEqual(err({ code: 'payments.payout-account.under-review' }));
      expect((h.deps.identity as unknown as { checks: string[] }).checks).toHaveLength(checks);
      stepUp.give(PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE.key, `${changeId}:account-closed`);
      const settled = await new ResolvePayoutAccountReport(h.gate, adminDeps()).execute(
        actor('admin'),
        { sellerId: SELLER, changeId, resolution: 'account-closed' },
      );
      expect(settled.ok).toBe(true);
      expect((await connect()).ok).toBe(true);
    });

    it.each([
      ['the state of the account', 'account.updated'],
      ['the event of the bank account', 'account.external_account.created'],
    ] as const)('waits, pauses and is announced once when %s comes first', async (_name, first) => {
      await closed();
      await connect();
      later(1);
      // No bank account yet: nothing is a change.
      h.connect.readAnswer = newBank({
        externalAccountCount: 0,
        defaultExternalAccountId: null,
        payoutsEnabled: false,
        transfersActive: false,
      });
      expect(await event('account.updated')).toBe('account-updated');
      expect(kinds()).toEqual(['closed']);
      later(1);
      h.connect.readAnswer = newBank();
      expect(await event(first)).toBe('account-updated');
      expect(kinds()).toEqual(['closed', 'replaced']);
      const waiting = row().coolingOffUntil!;
      expect(waiting.epochMilliseconds).toBeGreaterThan(h.clock.now().epochMilliseconds);
      expect(row()).toMatchObject({
        status: 'enabled',
        firstBankPending: false,
        payoutsPausedUntil: waiting,
        externalAccountHmac: h.hmacOf(NEW_BANK),
      });
      later(1);
      await event('account.external_account.created');
      expect(kinds()).toEqual(['closed', 'replaced']);
      expect(row().coolingOffUntil).toEqual(waiting);
      expect(mails()).toBe(2);
      expect(await h.useCases.instruct.execute(h.system, h.request())).toEqual(
        ok({ kind: 'refused', code: 'payments.transfer.cooling-off' }),
      );
      // The next bank account is a change like any other.
      later(1);
      h.connect.readAnswer = newBank({ defaultExternalAccountId: 'ba_test_third' });
      await event('account.external_account.created');
      expect(kinds()).toEqual(['closed', 'replaced', 'added']);
    });

    it('takes no bank account for the first one while Stripe shows none', async () => {
      await closed();
      await connect();
      const none = { externalAccountCount: 0, defaultExternalAccountId: null };
      // Added and taken away again, and the two events arrive the wrong way round.
      h.connect.readAnswer = newBank(none);
      await event('account.external_account.deleted');
      later(1);
      await event('account.external_account.created');
      expect(kinds()).toEqual(['closed', 'removed', 'added']);
      expect(row()).toMatchObject({ firstBankPending: true, externalAccountHmac: null });
      later(24 * 15);
      expect(await h.useCases.instruct.execute(h.system, h.request())).toEqual(
        ok({ kind: 'refused', code: 'payments.transfer.account-not-ready' }),
      );
      // The bank account that is there in the end waits as any first one does.
      h.connect.readAnswer = newBank();
      await event('account.updated');
      await event('account.external_account.created');
      expect(kinds()).toEqual(['closed', 'removed', 'added', 'replaced']);
      expect(row().firstBankPending).toBe(false);
      expect(await h.useCases.instruct.execute(h.system, h.request())).toEqual(
        ok({ kind: 'refused', code: 'payments.transfer.cooling-off' }),
      );
    });

    it('is not touched by a late event of the old account', async () => {
      await closed();
      await connect();
      const before = row();
      h.connect.readAnswer = REFUSED;
      h.connect.closureAnswer = ok(closure(true));
      expect(await event('account.application.deauthorized', ACCOUNT)).toBe('other-market');
      expect(row()).toEqual(before);
    });

    it('is not needed to settle a late report about the old account', async () => {
      await closed();
      const old = h.accounts.changes.at(-1)!.id;
      later(1);
      await connect();
      later(1);
      h.connect.readAnswer = newBank();
      await event('account.updated');
      const young = h.accounts.changes.at(-1)!.id;
      expect((await report(old)).ok).toBe(true);
      expect((await report(young)).ok).toBe(true);
      const settle = (changeId: string) => {
        stepUp.give(PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE.key, `${changeId}:account-closed`);
        return new ResolvePayoutAccountReport(h.gate, adminDeps()).execute(actor('admin'), {
          sellerId: SELLER,
          changeId,
          resolution: 'account-closed',
        });
      };
      expect((await settle(old)).ok).toBe(true);
      // The new account is open, so a report about it is not settled this way.
      expect(await settle(young)).toEqual(err({ code: 'payments.payout-account.not-closed' }));
    });

    it('gets no money before its bank account was seen, and nothing of the old account', async () => {
      await closed();
      await connect();
      h.accounts.rows.set(h.accountKey, {
        ...row(),
        status: 'enabled',
        externalAccountHmac: h.hmacOf(NEW_BANK),
      });
      expect(await h.useCases.instruct.execute(h.system, h.request())).toEqual(
        ok({ kind: 'refused', code: 'payments.transfer.account-not-ready' }),
      );
      // A late word about the closed account never links it to the seller again.
      h.accounts.rows.set(h.accountKey, { ...row(), accountRef: null });
      h.connect.readAnswer = ok(h.accountSnapshot());
      expect(await event('account.updated', ACCOUNT)).toBe('rejected');
      expect(row().accountRef).toBeNull();
    });
  });
});

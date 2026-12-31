import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { SubjectStepUp } from '../../../../test/support/certification-registry-fakes';
import { FakeAccountSellerNames } from '../../../../test/support/payments-account-list-fakes';
import type {
  FakeIdentityFacade,
  MemoryReportStore,
} from '../../../../test/support/payments-fakes';
import {
  ACCOUNT,
  buildTransferHarness,
  SELLER,
  T0,
} from '../../../../test/support/transfer-harness';
import { PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE } from '../contracts/permissions';
import type { AccountEventType } from './ports/stripe-event-inbox';
import { AdminViewConnectedAccount } from './use-cases/admin-view-connected-account.use-case';
import { ReportPayoutAccountChangeForSeller } from './use-cases/report-payout-account-change-for-seller.use-case';
import { ReportPayoutAccountChange } from './use-cases/report-payout-account-change.use-case';
import { ResolvePayoutAccountReport } from './use-cases/resolve-payout-account-change-report.use-case';
import { SyncPayoutSchedules } from './use-cases/sync-payout-schedules.use-case';
import { ViewPayoutAccount } from './use-cases/view-payout-account.use-case';
import { WithdrawPayoutAccountReport } from './use-cases/withdraw-payout-account-change-report.use-case';

// Condition HP-2 in memory on both Market fixtures: every change of a payout account after the first is
// announced, "this wasn't me" stops the transfers and keeps the payouts paused, only the owner's
// withdrawal plus an admin let them go, and a closed account is a change too.

const CODE = '123456';
const OWNER = '01990000-0000-7000-8000-0000000000c1' as Id<'Account'>;
const OTHER_SELLER = '01990000-0000-7000-8000-0000000000b2';
const GHOST = '01990000-0000-7000-8000-0000000000ff';
const NOTED = 'payments.payout-account-report-noted.v1';
const DAYS_14 = { hours: 14 * 24 };
const ACTION = PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE.key;
const refused = (code: string) => err({ code: `payments.payout-account.${code}` });

describe.each(['AU', 'ZZ'] as const)('"this wasn\'t me" in market %s', (code) => {
  let h: ReturnType<typeof buildTransferHarness>;
  let reports: MemoryReportStore;
  let stepUp: SubjectStepUp;
  let names: FakeAccountSellerNames;
  let events: number;
  beforeEach(() => {
    h = buildTransferHarness(code);
    reports = h.deps.reports as MemoryReportStore;
    stepUp = new SubjectStepUp();
    names = new FakeAccountSellerNames();
    events = 0;
  });

  const actor = (population: 'seller' | 'admin', sellerId: string | null): CallContext =>
    testCallContext(
      h.market,
      testAuthenticatedActor(h.market, {
        population,
        accountId: OWNER,
        sessionId: '01990000-0000-7000-8000-0000000000d1' as Id<'Session'>,
        sellerId: sellerId as Id<'Seller'> | null,
      }),
    );
  const owner = () => actor('seller', SELLER);
  const admin = () => actor('admin', null);
  const adminDeps = () => ({ ...h.deps, stepUp, sellerNames: names });

  const report = (changeId: unknown, context = owner(), given: unknown = CODE) =>
    new ReportPayoutAccountChange(h.gate, h.deps).execute(context, { changeId, code: given });
  const withdraw = (changeId: unknown, context = owner(), given: unknown = CODE) =>
    new WithdrawPayoutAccountReport(h.gate, h.deps).execute(context, { changeId, code: given });
  const reportFor = (changeId: string, sellerId: string = SELLER, context = admin()) =>
    new ReportPayoutAccountChangeForSeller(h.gate, adminDeps()).execute(context, {
      sellerId,
      changeId,
    });
  const resolve = (changeId: string, resolution: unknown, context = admin()) =>
    new ResolvePayoutAccountReport(h.gate, adminDeps()).execute(context, {
      sellerId: SELLER,
      changeId,
      resolution,
    });
  const proven = (changeId: string, step: string) => stepUp.give(ACTION, `${changeId}:${step}`);
  const identity = () => h.deps.identity as unknown as FakeIdentityFacade;
  const view = () => new ViewPayoutAccount(h.gate, h.deps).execute(owner(), {});
  const sync = () => new SyncPayoutSchedules(h.gate, h.deps).execute(h.system, {});

  /** One Connect event of the account, stored and applied at the current instant. */
  const event = async (type: AccountEventType) => {
    const eventId = `evt_test_${(events += 1)}`;
    await h.inbox.record(h.market, {
      eventId,
      type,
      objectId: ACCOUNT,
      receivedAt: h.clock.now(),
    });
    await h.useCases.apply.execute(h.system, {});
    return h.inbox.rows.get(`${code}/${eventId}`)!.outcome;
  };
  /** A ready account whose bank account has just changed; answers the change's id. */
  const changed = async (): Promise<string> => {
    await h.ready();
    expect(await event('account.external_account.updated')).toBe('account-updated');
    return h.accounts.changes.at(-1)!.id;
  };
  const row = () => h.accounts.rows.get(h.accountKey)!;
  const told = () => h.outbox.events.map((e) => e.type);
  const audited = () => h.audit.rows.map((r) => r.action);
  /** After the waiting period, with nothing else that would stop a transfer. */
  const afterWaiting = () => {
    h.clock.set(row().coolingOffUntil!.add({ hours: 1 }));
    h.accounts.rows.set(h.accountKey, { ...row(), lastReadAt: h.clock.now() });
  };
  const pay = () => h.useCases.instruct.execute(h.system, h.request());

  describe('the announcement', () => {
    it('tells of every change after the first, with ids only', async () => {
      const changeId = await changed();
      expect(told()).toEqual(['payments.payout-account-changed.v1']);
      expect(h.outbox.events[0]!.payload).toEqual({ changeId, sellerId: SELLER });
    });

    it('says nothing about the first bank account of a new account', async () => {
      await h.accounts.insert(h.market, SELLER, T0);
      await h.accounts.linkRef(h.market, SELLER, ACCOUNT);
      h.connect.readAnswer = ok(h.accountSnapshot());
      await event('account.external_account.created');
      expect(h.accounts.changes.map((c) => c.kind)).toEqual(['initial']);
      expect(told()).toEqual([]);
    });
  });

  describe('a closed account', () => {
    it.each([
      [
        'Stripe refuses to read it',
        () => (h.connect.readAnswer = err({ code: 'payment.provider-rejected' }) as never),
      ],
      [
        'Stripe says it is rejected',
        () =>
          (h.connect.readAnswer = ok(
            h.accountSnapshot({
              transfersActive: false,
              payoutsEnabled: false,
              disabledReason: 'rejected.other',
            }),
          )),
      ],
    ])('is a change that is announced once when %s', async (_name, stripe) => {
      await h.ready();
      stripe();
      expect(await event('account.application.deauthorized')).toBe('account-updated');
      await event('account.application.deauthorized');
      expect(row()).toMatchObject({ status: 'rejected', payoutsEnabled: false });
      expect(h.accounts.changes.map((c) => [c.kind, c.coolingOffUntil])).toEqual([
        ['closed', null],
      ]);
      expect(told()).toEqual(['payments.payout-account-changed.v1']);
      expect(await pay()).toMatchObject(ok({ kind: 'refused' }));
      expect(h.transferGateway.creates).toHaveLength(0);
    });

    it('is not believed while Stripe still shows the account enabled or gives no answer', async () => {
      await h.ready();
      expect(await event('account.application.deauthorized')).toBeNull();
      h.connect.readAnswer = err({ code: 'payment.provider-unavailable' });
      expect(await event('account.application.deauthorized')).toBeNull();
      expect(row().status).toBe('enabled');
      expect(told()).toEqual([]);
    });
  });

  describe('the owner reports', () => {
    it('stops transfers, keeps the pause for 14 days and tells the others', async () => {
      const changeId = await changed();
      const revision = row().payoutScheduleRevision;
      const result = await report(changeId);
      expect(result).toMatchObject(
        ok({ changes: [{ id: changeId, report: { state: 'open', channel: 'seller-panel' } }] }),
      );
      expect(row().payoutsPausedUntil).toEqual(T0.add(DAYS_14));
      expect(row().payoutScheduleRevision).toBe(revision + 1);
      expect(told()).toEqual([
        'payments.payout-account-changed.v1',
        'payments.payout-account-change-reported.v1',
      ]);
      expect(audited()).toContain('payments.payout-change.reported');
      afterWaiting();
      expect(await pay()).toEqual(
        ok({ kind: 'refused', code: 'payments.transfer.account-under-review' }),
      );
      expect(h.transferGateway.creates).toHaveLength(0);
    });

    it('changes nothing when it is repeated', async () => {
      const changeId = await changed();
      await report(changeId);
      const before = [row(), told().length];
      expect((await report(changeId)).ok).toBe(true);
      expect([row(), told().length]).toEqual(before);
      expect(reports.rows).toHaveLength(1);
    });

    it("asks for a current code, and spends none on a change that is not the seller's", async () => {
      const changeId = await changed();
      const identity = h.deps.identity as unknown as FakeIdentityFacade;
      for (const strange of [GHOST, 'nope', undefined]) {
        expect(await report(strange)).toEqual(refused('change-not-found'));
      }
      expect(await report(changeId, actor('seller', OTHER_SELLER))).toEqual(
        refused('change-not-found'),
      );
      expect(identity.checks).toEqual([]);
      expect(await report(changeId, owner(), '000000')).toEqual(
        err({ code: 'second-factor.invalid' }),
      );
      expect(reports.rows).toEqual([]);
    });

    it('refuses an admin who acts as the seller, and every other actor', async () => {
      const changeId = await changed();
      const person = owner();
      const acting = { ...person, actor: { ...person.actor, actingAs: { accountId: OWNER } } };
      for (const context of [acting as CallContext, admin(), h.system, h.anonymous]) {
        expect((await report(changeId, context)).ok).toBe(false);
        expect((await withdraw(changeId, context)).ok).toBe(false);
      }
      expect(reports.rows).toEqual([]);
    });

    it('sees no change of another Market', async () => {
      const changeId = await changed();
      const there = h.accounts.changes[0]!;
      h.accounts.changes[0] = { ...there, market: code === 'AU' ? 'ZZ' : 'AU' };
      expect(await report(changeId)).toEqual(refused('change-not-found'));
    });
  });

  describe('letting go', () => {
    it('needs the owner first and then an admin, and never comes before the waiting period ends', async () => {
      const changeId = await changed();
      const waiting = row().coolingOffUntil!;
      await report(changeId);
      proven(changeId, 'owner-confirmed');
      expect(await resolve(changeId, 'owner-confirmed')).toEqual(refused('report-not-withdrawn'));
      expect(stepUp.spent).toEqual([]);

      expect(await withdraw(changeId)).toMatchObject(
        ok({ changes: [{ report: { state: 'withdrawn' } }] }),
      );
      expect(row().payoutsPausedUntil).toEqual(T0.add(DAYS_14));
      expect(told().at(-1)).toBe('payments.payout-account-report-noted.v1');
      expect(h.outbox.events.at(-1)).toMatchObject({
        aggregateVersion: 2,
        payload: { news: 'withdrawn' },
      });
      const count = told().length;
      expect((await withdraw(changeId)).ok).toBe(true);
      expect(told()).toHaveLength(count);

      expect(await resolve(changeId, 'owner-confirmed')).toMatchObject(
        ok({ changes: [{ report: { state: 'settled', resolution: 'owner-confirmed' } }] }),
      );
      expect(row().payoutsPausedUntil).toEqual(waiting);
      afterWaiting();
      expect(await pay()).toMatchObject(ok({ kind: 'accepted' }));
      proven(changeId, 'owner-confirmed');
      expect(await resolve(changeId, 'owner-confirmed')).toEqual(refused('report-settled'));
      expect(await withdraw(changeId)).toEqual(refused('report-not-withdrawable'));
    });

    it('keeps the pause while another report of the seller is open', async () => {
      const first = await changed();
      await event('account.external_account.created');
      const second = h.accounts.changes.at(-1)!.id;
      await report(first);
      await report(second);
      await withdraw(first);
      proven(first, 'owner-confirmed');
      expect((await resolve(first, 'owner-confirmed')).ok).toBe(true);
      expect(row().payoutsPausedUntil).toEqual(T0.add(DAYS_14));
      afterWaiting();
      expect(await pay()).toEqual(
        ok({ kind: 'refused', code: 'payments.transfer.account-under-review' }),
      );
    });

    it('settles with a closed account only when Stripe has closed it', async () => {
      const changeId = await changed();
      await report(changeId);
      proven(changeId, 'account-closed');
      expect(await resolve(changeId, 'account-closed')).toEqual(refused('not-closed'));
      h.connect.readAnswer = err({ code: 'payment.provider-rejected' }) as never;
      await event('account.application.deauthorized');
      expect((await resolve(changeId, 'account-closed')).ok).toBe(true);
      expect(row().payoutsPausedUntil).toEqual(T0.add(DAYS_14));
    });

    it('leaves the pause of a closed account alone when the owner confirms another change', async () => {
      const first = await changed();
      await event('account.external_account.created');
      const second = h.accounts.changes.at(-1)!.id;
      await report(first);
      await report(second);
      h.connect.readAnswer = err({ code: 'payment.provider-rejected' }) as never;
      await event('account.application.deauthorized');
      proven(second, 'account-closed');
      expect((await resolve(second, 'account-closed')).ok).toBe(true);
      await withdraw(first);
      proven(first, 'owner-confirmed');
      expect((await resolve(first, 'owner-confirmed')).ok).toBe(true);
      expect(row().payoutsPausedUntil).toEqual(T0.add(DAYS_14));
    });

    it('tells the admins once, two days ahead, that the pause of an open report ends', async () => {
      const changeId = await changed();
      await report(changeId);
      h.clock.set(T0.add({ hours: 12 * 24 - 1 }));
      await sync();
      expect(told()).not.toContain('payments.payout-account-report-noted.v1');
      h.clock.set(T0.add({ hours: 12 * 24 }));
      await sync();
      await sync();
      expect(told().filter((type) => type === NOTED)).toHaveLength(1);
      expect(h.outbox.events.at(-1)).toMatchObject({
        aggregateVersion: 4,
        payload: { news: 'pause-ending' },
      });
    });

    it('says nothing ahead about a settled report or a closed account', async () => {
      const changeId = await changed();
      await report(changeId);
      h.accounts.rows.set(h.accountKey, { ...row(), status: 'rejected' });
      h.clock.set(T0.add({ hours: 13 * 24 }));
      await sync();
      expect(told()).not.toContain(NOTED);
    });

    it('tells the admins at once of a report that came too late for a pause', async () => {
      const changeId = await changed();
      h.clock.set(T0.add(DAYS_14).add({ hours: 1 }));
      expect((await report(changeId)).ok).toBe(true);
      expect(h.outbox.events.slice(-2)).toMatchObject([
        { type: 'payments.payout-account-change-reported.v1' },
        { type: NOTED, aggregateVersion: 5, payload: { news: 'no-pause' } },
      ]);
      expect(row().payoutsPausedUntil).toEqual(T0.add({ hours: 24 }));
    });

    it('is not told that a report counts again after it was withdrawn or settled', async () => {
      const changeId = await changed();
      await report(changeId);
      // While it is open the answer stays the same.
      expect((await report(changeId)).ok).toBe(true);
      await withdraw(changeId);
      const spent = identity().checks.length;
      expect(await report(changeId)).toEqual(refused('already-reported'));
      expect(identity().checks).toHaveLength(spent);
      proven(changeId, 'owner-confirmed');
      expect((await resolve(changeId, 'owner-confirmed')).ok).toBe(true);
      expect(await report(changeId)).toEqual(refused('already-reported'));
      expect(reports.rows).toHaveLength(1);
      // Support once more: its first report counts, its second after the settling does not.
      proven(changeId, 'report');
      expect((await reportFor(changeId)).ok).toBe(true);
      h.accounts.rows.set(h.accountKey, { ...row(), status: 'rejected' });
      proven(changeId, 'account-closed');
      expect((await resolve(changeId, 'account-closed')).ok).toBe(true);
      proven(changeId, 'report');
      expect(await reportFor(changeId)).toEqual(refused('already-reported'));
    });

    it('tells the admins once when the pause ends with the report still open', async () => {
      const changeId = await changed();
      await report(changeId);
      await sync();
      h.clock.set(T0.add(DAYS_14).add({ hours: 1 }));
      await sync();
      expect(h.outbox.events.at(-1)).toMatchObject({
        aggregateVersion: 3,
        payload: { news: 'pause-ended' },
      });
      const count = told().length;
      await sync();
      expect(told()).toHaveLength(count);
      // Stripe pays out again, but Mondapac still sends nothing.
      h.accounts.rows.set(h.accountKey, { ...row(), lastReadAt: h.clock.now() });
      expect(await pay()).toEqual(
        ok({ kind: 'refused', code: 'payments.transfer.account-under-review' }),
      );
    });
  });

  describe('support', () => {
    it('reports with a code for this change, and the panel cannot take it back', async () => {
      const changeId = await changed();
      expect(await reportFor(changeId)).toEqual(
        err({ code: 'second-factor.required', actionKey: ACTION, subject: `${changeId}:report` }),
      );
      // A code for another step does not count.
      proven(changeId, 'account-closed');
      expect((await reportFor(changeId)).ok).toBe(false);
      expect(reports.rows).toEqual([]);
      proven(changeId, 'report');
      expect(await reportFor(changeId)).toMatchObject(
        ok({ changes: [{ report: { state: 'open', channel: 'support' } }] }),
      );
      expect(await withdraw(changeId)).toEqual(refused('report-not-withdrawable'));
      proven(changeId, 'owner-confirmed');
      expect(await resolve(changeId, 'owner-confirmed')).toEqual(refused('report-not-withdrawn'));
      expect(await view()).toMatchObject(ok({ changes: [{ report: { channel: 'support' } }] }));
    });

    // Hassan, HP-2 review: whoever holds the panel must not use up the report before support.
    it.each(['reported', 'withdrawn', 'settled'] as const)(
      'reports beside the report of the panel, also when that one is %s',
      async (state) => {
        const changeId = await changed();
        await report(changeId);
        if (state !== 'reported') await withdraw(changeId);
        if (state === 'settled') {
          proven(changeId, 'owner-confirmed');
          expect((await resolve(changeId, 'owner-confirmed')).ok).toBe(true);
        }
        proven(changeId, 'report');
        expect(await reportFor(changeId)).toMatchObject(
          ok({ changes: [{ report: { state: 'open', channel: 'support' } }] }),
        );
        expect(reports.rows).toHaveLength(2);
        expect(row().payoutsPausedUntil).toEqual(T0.add(DAYS_14));
        expect(told().at(-1)).toBe('payments.payout-account-change-reported.v1');
        // The panel ends nothing any more, and no admin can take its word.
        expect(await withdraw(changeId)).toEqual(refused('report-not-withdrawable'));
        proven(changeId, 'owner-confirmed');
        expect(await resolve(changeId, 'owner-confirmed')).toEqual(refused('report-not-withdrawn'));
        afterWaiting();
        expect(await pay()).toEqual(
          ok({ kind: 'refused', code: 'payments.transfer.account-under-review' }),
        );
        // A closed account settles whatever is open about the change.
        h.connect.readAnswer = err({ code: 'payment.provider-rejected' }) as never;
        await event('account.application.deauthorized');
        proven(changeId, 'account-closed');
        expect((await resolve(changeId, 'account-closed')).ok).toBe(true);
        expect(reports.rows.every((r) => r.resolvedAt !== null)).toBe(true);
      },
    );

    it('finds the change only under its own seller, and takes only known answers', async () => {
      const changeId = await changed();
      proven(changeId, 'report');
      expect(await reportFor(changeId, OTHER_SELLER)).toEqual(refused('change-not-found'));
      expect(await reportFor(GHOST)).toEqual(refused('change-not-found'));
      expect(await resolve(changeId, 'owner-confirmed')).toEqual(refused('change-not-found'));
      expect(await resolve(changeId, 'whatever')).toMatchObject(err({ code: 'validation.failed' }));
      expect(await reportFor(changeId, SELLER, owner())).toEqual(err({ code: 'access.denied' }));
      expect(await resolve(changeId, 'account-closed', owner())).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(stepUp.spent).toEqual([]);
    });

    it('keeps an older change in view while its report is open', async () => {
      const changeId = await changed();
      await report(changeId);
      for (let n = 0; n < 11; n += 1) {
        h.clock.set(h.clock.now().add({ minutes: 1 }));
        await event('account.external_account.updated');
      }
      const seen = await new AdminViewConnectedAccount(h.gate, adminDeps()).execute(admin(), {
        sellerId: SELLER,
      });
      if (!seen.ok) throw new Error(seen.error.code);
      expect(seen.value.changes).toHaveLength(11);
      expect(seen.value.changes.at(-1)).toMatchObject({ id: changeId, report: { state: 'open' } });
    });
  });

  it('never moves the pause back from a later waiting period', async () => {
    const changeId = await changed();
    await report(changeId);
    const until = row().payoutsPausedUntil!;
    await event('account.external_account.updated');
    expect(Temporal.Instant.compare(row().payoutsPausedUntil!, until)).toBe(0);
  });
});

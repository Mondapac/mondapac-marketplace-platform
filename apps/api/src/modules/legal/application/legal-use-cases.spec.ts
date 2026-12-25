import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { EMAIL_KINDS, type EmailKind } from '../domain/marketing-consent';
import { LegalFacadeImplementation } from '../presentation/legal.facade';
import type { LegalDependencies } from './legal-dependencies';
import { InMemoryMarketingConsents } from './testing/in-memory-marketing-consents';
import { RecordingLegalOutbox } from './testing/recording-legal-outbox';
import { MarketingPushConsentOf } from './use-cases/marketing-push-consent-of.use-case';
import { MarketingEmailConsentOf } from './use-cases/marketing-email-consent-of.use-case';
import { ReadNewMarketingEmailAgreements } from './use-cases/read-new-marketing-email-agreements.use-case';
import { SetEmailPreferences } from './use-cases/set-email-preferences.use-case';
import { SetPushConsent } from './use-cases/set-push-consent.use-case';
import { ViewEmailPreferences } from './use-cases/view-email-preferences.use-case';
import { ViewPushConsent } from './use-cases/view-push-consent.use-case';
import { WithdrawMarketingEmailByLink } from './use-cases/withdraw-marketing-email-by-link.use-case';

// Marketing email consent in memory on both Market fixtures: express opt-in (nothing until the
// customer says yes), only real changes are recorded with their source, the unsubscribe link only
// withdraws, a send asks as the system actor, and every other actor is refused.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-18T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ALICE = id<'Account'>(0xa1);
const BOB = id<'Account'>(0xb2);

describe.each([['AU'], ['ZZ']] as const)('marketing email consent in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const as = (population: 'customer' | 'seller' | 'admin', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `leg-${population}-abcd`,
    );
  const alice = as('customer', ALICE);
  const bob = as('customer', BOB);
  const system = testCallContext(market, 'system');
  const anonymous = testCallContext(market, 'anonymous');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let store: InMemoryMarketingConsents;
  let units: FakeUnitOfWork;
  let outbox: RecordingLegalOutbox;
  let choosesKinds: boolean;
  let deps: LegalDependencies;
  let uc: {
    view: ViewEmailPreferences;
    set: SetEmailPreferences;
    consentOf: MarketingEmailConsentOf;
    pushConsentOf: MarketingPushConsentOf;
    withdraw: WithdrawMarketingEmailByLink;
    viewPush: ViewPushConsent;
    setPush: SetPushConsent;
  };

  beforeEach(() => {
    clock = new FixedClock(T0);
    store = new InMemoryMarketingConsents();
    units = new FakeUnitOfWork();
    outbox = new RecordingLegalOutbox();
    choosesKinds = false;
    deps = {
      unitOfWork: units,
      consents: store,
      policy: { emailKindsEnabled: () => choosesKinds },
      ids: new SequenceIdGenerator(clock),
      clock,
      outbox,
    };
    uc = {
      view: new ViewEmailPreferences(gate, deps),
      set: new SetEmailPreferences(gate, deps),
      consentOf: new MarketingEmailConsentOf(gate, deps),
      pushConsentOf: new MarketingPushConsentOf(gate, deps),
      withdraw: new WithdrawMarketingEmailByLink(gate, deps),
      viewPush: new ViewPushConsent(gate, deps),
      setPush: new SetPushConsent(gate, deps),
    };
  });

  it('starts with no consent and records nothing for a "no" that changes nothing', async () => {
    expect(await uc.view.execute(alice, {})).toEqual({
      ok: true,
      value: { marketing: false, kinds: null, changedAt: null },
    });
    expect(await uc.set.execute(alice, { marketing: false, source: 'sign-up' })).toEqual({
      ok: true,
      value: { marketing: false, kinds: null, changedAt: null },
    });
    expect(store.changes).toEqual([]);
    expect(outbox.events).toEqual([]);
    expect(await uc.consentOf.execute(system, { accountId: ALICE, kind: 'offers' })).toEqual({
      ok: true,
      value: { granted: false },
    });
  });

  it('records the opt-in with its source, then a withdrawal from the account page', async () => {
    const given = await uc.set.execute(alice, { marketing: true, source: 'sign-up' });
    expect(given).toEqual({ ok: true, value: { marketing: true, kinds: null, changedAt: T0 } });
    expect(units.units.at(-1)?.options).toEqual({ isolation: 'serializable' });
    expect(await uc.consentOf.execute(system, { accountId: ALICE, kind: 'offers' })).toEqual({
      ok: true,
      value: { granted: true },
    });

    clock.advance(Temporal.Duration.from({ minutes: 5 }));
    await uc.set.execute(alice, { marketing: true });
    clock.advance(Temporal.Duration.from({ minutes: 5 }));
    const withdrawn = await uc.set.execute(alice, { marketing: false });
    expect(withdrawn).toMatchObject({ ok: true, value: { marketing: false } });

    expect(
      store.changes.map(({ granted, source, marketId }) => [granted, source, marketId]),
    ).toEqual([
      [true, 'sign-up', code],
      [false, 'account', code],
    ]);
    expect(await uc.consentOf.execute(system, { accountId: ALICE, kind: 'offers' })).toEqual({
      ok: true,
      value: { granted: false },
    });
    // Bob never agreed.
    expect(await uc.view.execute(bob, {})).toMatchObject({ value: { marketing: false } });

    // One event per real change, in the change's Market: the account and the channel, never the
    // value or the source; the aggregate is the change appended to the history.
    expect(outbox.events).toEqual([
      expect.objectContaining({
        type: 'legal.marketing-consent-changed.v1',
        aggregateId: store.changes[0]!.id,
        aggregateVersion: 1,
        occurredAt: T0,
        payload: { accountId: ALICE, channel: 'email' },
        marketId: code,
      }),
      expect.objectContaining({
        type: 'legal.marketing-consent-changed.v1',
        aggregateId: store.changes[1]!.id,
        occurredAt: T0.add({ minutes: 10 }),
        payload: { accountId: ALICE, channel: 'email' },
        marketId: code,
      }),
    ]);
    expect(JSON.stringify(outbox.events)).not.toMatch(/granted|marketing"|sign-up|account"/);
  });

  it('writes no event when the change cannot be stored (one unit: neither or both)', async () => {
    const failing = Object.assign(Object.create(store) as InMemoryMarketingConsents, {
      record: () => Promise.reject(new Error('down')),
    });
    const deps: LegalDependencies = {
      unitOfWork: units,
      consents: failing,
      policy: { emailKindsEnabled: () => false },
      ids: new SequenceIdGenerator(clock),
      clock,
      outbox,
    };
    await expect(
      new SetEmailPreferences(gate, deps).execute(alice, { marketing: true }),
    ).rejects.toThrow('down');
    expect(outbox.events).toEqual([]);
  });

  it.each([
    [{}, [{ path: 'marketing', code: 'required' }]],
    [{ marketing: 'yes' }, [{ path: 'marketing', code: 'type' }]],
    [{ marketing: true, source: 'unsubscribe-link' }, [{ path: 'source', code: 'one-of' }]],
    [{ marketing: true, source: 7 }, [{ path: 'source', code: 'one-of' }]],
  ])('refuses the body %j', async (body, fields) => {
    expect(await uc.set.execute(alice, body)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields },
    });
    expect(store.changes).toEqual([]);
  });

  it('withdraws by the link once; a second click and an account without consent change nothing', async () => {
    await uc.set.execute(alice, { marketing: true, source: 'account' });
    expect(await uc.withdraw.execute(anonymous, { accountId: ALICE })).toEqual({
      ok: true,
      value: { withdrawn: true },
    });
    expect(await uc.withdraw.execute(anonymous, { accountId: ALICE })).toEqual({
      ok: true,
      value: { withdrawn: false },
    });
    expect(await uc.withdraw.execute(anonymous, { accountId: BOB })).toEqual({
      ok: true,
      value: { withdrawn: false },
    });
    expect(store.changes.map(({ granted, source }) => [granted, source])).toEqual([
      [true, 'account'],
      [false, 'unsubscribe-link'],
    ]);
    // The link's withdrawal is announced like any change; the repeated click is not.
    expect(outbox.events.map((event) => event.payload)).toEqual([
      { accountId: ALICE, channel: 'email' },
      { accountId: ALICE, channel: 'email' },
    ]);
  });

  it('serves the customer only; the consent check is for the system actor', async () => {
    for (const other of [as('seller', BOB), as('admin', BOB)]) {
      expect(await uc.view.execute(other, {})).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await uc.set.execute(other, { marketing: true })).toMatchObject({ ok: false });
    }
    expect(await uc.view.execute(anonymous, {})).toMatchObject({ ok: false });
    expect(outbox.events).toEqual([]);
    expect(await uc.consentOf.execute(alice, { accountId: ALICE, kind: 'offers' })).toMatchObject({
      ok: false,
    });
    expect(
      await uc.consentOf.execute(anonymous, { accountId: ALICE, kind: 'offers' }),
    ).toMatchObject({
      ok: false,
    });
    expect(store.changes).toEqual([]);
  });

  it('passes the caller through the facade unchanged', async () => {
    const facade = new LegalFacadeImplementation({
      marketingEmailConsentOf: uc.consentOf,
      withdrawMarketingEmailByLink: uc.withdraw,
      readMarketingEmailAudience: undefined as never,
      readNewMarketingEmailAgreements: undefined as never,
      viewPushConsent: uc.viewPush,
      setPushConsent: uc.setPush,
      marketingPushConsentOf: uc.pushConsentOf,
      readMarketingPushAudience: undefined as never,
    });
    await uc.set.execute(alice, { marketing: true });
    expect(await facade.marketingEmailConsentOf(system, ALICE, 'offers')).toEqual({
      ok: true,
      value: { granted: true },
    });
    expect(await facade.marketingEmailConsentOf(alice, ALICE, 'offers')).toMatchObject({
      ok: false,
    });
    expect(await facade.withdrawMarketingEmailByLink(anonymous, ALICE)).toEqual({
      ok: true,
      value: { withdrawn: true },
    });
    const phone = { granted: true, wording: 'phone-1' } as const;
    expect(await facade.setOwnPushConsent(bob, phone)).toMatchObject({ ok: true });
    expect(await facade.ownPushConsent(bob)).toEqual({ ok: true, value: { granted: true } });
    expect(await facade.ownPushConsent(alice)).toEqual({ ok: true, value: { granted: false } });
    const mayPush = { ok: true, value: { granted: true } };
    expect(await facade.marketingPushConsentOf(system, BOB, 'news')).toEqual(mayPush);
    expect(await facade.marketingPushConsentOf(bob, BOB, 'news')).toMatchObject({ ok: false });
  });

  describe('notifications on a phone or computer', () => {
    const agree = { granted: true, wording: 'phone-1' } as const;
    const mayMail = async () => {
      const answer = await uc.consentOf.execute(system, { accountId: ALICE, kind: 'offers' });
      return answer.ok && answer.value.granted;
    };

    const mayPush = async (kind: EmailKind) => {
      const answer = await uc.pushConsentOf.execute(system, { accountId: ALICE, kind });
      return answer.ok && answer.value.granted;
    };

    it('is asked by the sending job for offers and news, and for nothing else', async () => {
      expect(await mayPush('offers')).toBe(false);
      await uc.setPush.execute(alice, agree);
      const held = await Promise.all(EMAIL_KINDS.map(async (kind) => [kind, await mayPush(kind)]));
      expect(held.filter(([, may]) => may).map(([kind]) => kind)).toEqual(['offers', 'news']);
      for (const context of [alice, anonymous, as('admin', ALICE)]) {
        const input = { accountId: ALICE, kind: 'offers' } as const;
        expect(await uc.pushConsentOf.execute(context, input)).toMatchObject({ ok: false });
      }
    });

    it('is a consent of its own: neither channel gives or takes back the other', async () => {
      await uc.setPush.execute(alice, agree);
      expect(await mayMail()).toBe(false);
      await uc.set.execute(alice, { marketing: true });
      await uc.setPush.execute(alice, { granted: false });
      expect(await mayMail()).toBe(true);
      expect(await mayPush('offers')).toBe(false);
      await uc.setPush.execute(alice, agree);
      await uc.withdraw.execute(anonymous, { accountId: ALICE });
      expect(await uc.viewPush.execute(alice, {})).toEqual({ ok: true, value: { granted: true } });
      expect(await mayMail()).toBe(false);
    });

    it('keeps the words agreed to, and records only real changes', async () => {
      await uc.setPush.execute(alice, { granted: false });
      await uc.setPush.execute(alice, agree);
      await uc.setPush.execute(alice, agree);
      const changes = store.changes;
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        channel: 'push',
        granted: true,
        source: 'account',
        kinds: ['offers', 'news'],
        wording: 'phone-1',
      });
      expect(outbox.events).toHaveLength(1);
      expect(outbox.events[0]).toMatchObject({ payload: { accountId: ALICE, channel: 'push' } });
      await uc.setPush.execute(alice, { granted: false });
      expect(store.changes).toHaveLength(2);
    });

    it.each([undefined, null, '', 'kinds-1', 'phone-2', ['phone-1']])(
      'refuses to agree to the words %j',
      async (wording) => {
        expect(await uc.setPush.execute(alice, { granted: true, wording })).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'wording', code: 'one-of' }] },
        });
        expect(store.changes).toHaveLength(0);
      },
    );

    it('serves the customer only', async () => {
      for (const context of [system, anonymous, as('seller', ALICE), as('admin', ALICE)]) {
        expect(await uc.viewPush.execute(context, {})).toMatchObject({ ok: false });
        expect(await uc.setPush.execute(context, agree)).toMatchObject({ ok: false });
      }
      expect(store.changes).toHaveLength(0);
    });
  });

  describe('who agreed for the first time lately', () => {
    const hours = (n: number) => T0.add({ hours: n });
    const agreed = async (
      window = { from: hours(-72), to: hours(-1) },
      context: CallContext = system,
      kind: EmailKind = 'offers',
    ) => {
      const page = await new ReadNewMarketingEmailAgreements(gate, deps).execute(context, {
        kind,
        ...window,
        after: null,
        limit: 500,
      });
      return page.ok ? page.value.accountIds : page.error.code;
    };
    let changes = 0;
    const change = (accountId: Id<'Account'>, at: number, kinds: readonly EmailKind[] | null) => {
      const row = {
        accountId,
        channel: 'email',
        granted: kinds !== null,
        source: 'account',
        kinds,
        wording: kinds === null ? null : 'kinds-1',
      } as const;
      changes += 1;
      return store.record(
        market,
        { ...row, id: id(0x400 + changes), changedAt: hours(at), createdAt: hours(at) },
        { ...row, id: id(0x500 + changes), occurredAt: hours(at) },
      );
    };

    it('names a first agreement inside the window that covers the kind', async () => {
      await change(ALICE, -2, ['offers', 'news']);
      await change(BOB, -2, ['news']);
      expect(await agreed()).toEqual([ALICE]);
      expect(await agreed(undefined, system, 'news')).toEqual([ALICE, BOB]);
      expect(await agreed({ from: hours(-72), to: hours(-2) })).toEqual([]);
      expect(await agreed({ from: hours(-2), to: hours(-1) })).toEqual([ALICE]);
    });

    it('leaves out one who agreed before, and one who withdrew', async () => {
      await change(ALICE, -500, ['offers']);
      await change(ALICE, -400, null);
      await change(ALICE, -2, ['offers']);
      await change(BOB, -3, ['offers']);
      await change(BOB, -2, null);
      expect(await agreed()).toEqual([]);
    });

    it('refuses a customer, a window that is no window and one that is too long', async () => {
      expect(await agreed(undefined, alice)).toBe('access.denied');
      expect(await agreed({ from: hours(0), to: hours(0) })).toBe('validation.failed');
      expect(await agreed({ from: hours(-31 * 24 - 1), to: hours(0) })).toBe('validation.failed');
    });
  });

  describe('the kinds of marketing email', () => {
    const mayGet = async (accountId: Id<'Account'> = ALICE): Promise<EmailKind[]> => {
      const held: EmailKind[] = [];
      for (const kind of EMAIL_KINDS) {
        const answer = await uc.consentOf.execute(system, { accountId, kind });
        if (answer.ok && answer.value.granted) held.push(kind);
      }
      return held;
    };
    const choose = (kinds: Record<string, unknown>, more: Record<string, unknown> = {}) =>
      uc.set.execute(alice, { kinds, wording: 'kinds-1', ...more });

    it('covers only what the words of the screen named', async () => {
      await uc.set.execute(alice, { marketing: true, source: 'sign-up' });
      await uc.set.execute(bob, { marketing: true, source: 'account' });
      expect(await mayGet(ALICE)).toEqual(['offers', 'news']);
      expect(await mayGet(BOB)).toEqual([...EMAIL_KINDS]);
      expect(store.changes.map(({ kinds, wording }) => [kinds, wording])).toEqual([
        [['offers', 'news'], 'sign-up-1'],
        [[...EMAIL_KINDS], 'settings-1'],
      ]);
    });

    it.each([
      ['sign-up', ['offers', 'news']],
      ['account', [...EMAIL_KINDS]],
    ] as const)('reads a %s consent older than the kinds by its screen', async (source, kinds) => {
      const old = {
        accountId: ALICE,
        channel: 'email',
        granted: true,
        source,
        kinds: null,
        wording: null,
      } as const;
      await store.record(
        market,
        { ...old, id: id<'MarketingConsent'>(0x301), changedAt: T0, createdAt: T0 },
        { ...old, id: id<'MarketingConsentChange'>(0x302), occurredAt: T0 },
      );
      expect(await mayGet()).toEqual(kinds);
    });

    it('changes only the kinds named, one record and one event per save', async () => {
      choosesKinds = true;
      expect(await choose({ news: true })).toEqual({
        ok: true,
        value: {
          marketing: true,
          kinds: { offers: false, news: true, 'cart-reminders': false, 'review-requests': false },
          changedAt: T0,
        },
      });
      expect(await mayGet()).toEqual(['news']);
      await choose({ offers: true, 'cart-reminders': true });
      await choose({ news: false });
      expect(await mayGet()).toEqual(['offers', 'cart-reminders']);
      // The same choice again, and turning off what is off already, record nothing.
      await choose({ offers: true, news: false });
      expect(store.changes.map(({ granted, kinds }) => [granted, kinds])).toEqual([
        [true, ['news']],
        [true, ['offers', 'news', 'cart-reminders']],
        [true, ['offers', 'cart-reminders']],
      ]);
      expect(outbox.events).toHaveLength(3);
      expect(JSON.stringify(outbox.events)).not.toMatch(/offers|news|kinds/);
    });

    it('is a withdrawal when the last kind goes, or all of them at once', async () => {
      choosesKinds = true;
      await choose({ offers: true });
      expect(await choose({ offers: false })).toMatchObject({ value: { marketing: false } });
      await choose({ offers: true, news: true });
      expect(await uc.set.execute(alice, { marketing: false })).toMatchObject({
        value: { marketing: false },
      });
      await choose({ offers: true, news: true });
      await uc.withdraw.execute(anonymous, { accountId: ALICE });
      expect(await mayGet()).toEqual([]);
      expect(store.changes.at(-1)).toMatchObject({ granted: false, kinds: null, wording: null });
      // One kind back on never brings the others back.
      await choose({ news: true });
      expect(await mayGet()).toEqual(['news']);
    });

    it('still respects a kind turned off after the Market stops offering the choice', async () => {
      choosesKinds = true;
      await choose({ offers: true });
      choosesKinds = false;
      expect(await uc.view.execute(alice, {})).toMatchObject({
        value: { marketing: true, kinds: null },
      });
      // "On" says nothing new for a customer who already gets some of the mail.
      await uc.set.execute(alice, { marketing: true });
      expect(await mayGet()).toEqual(['offers']);
      expect(store.changes).toHaveLength(1);
      expect(await choose({ news: true })).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'kinds', code: 'unknown-field' }],
        },
      });
    });

    it.each([
      [{ kinds: {}, wording: 'kinds-1' }, [{ path: 'kinds', code: 'required' }]],
      [{ kinds: ['offers'], wording: 'kinds-1' }, [{ path: 'kinds', code: 'type' }]],
      [{ kinds: null, wording: 'kinds-1' }, [{ path: 'kinds', code: 'type' }]],
      [
        { kinds: { sms: true, offers: 1 }, wording: 'kinds-1' },
        [
          { path: 'kinds.sms', code: 'unknown-field' },
          { path: 'kinds.offers', code: 'type' },
        ],
      ],
      [{ kinds: { offers: true } }, [{ path: 'wording', code: 'required' }]],
      [{ kinds: { offers: true }, wording: 'settings-1' }, [{ path: 'wording', code: 'one-of' }]],
      [
        { kinds: { offers: true }, wording: 'kinds-1', marketing: true },
        [{ path: 'marketing', code: 'unknown-field' }],
      ],
      [
        { kinds: { offers: true }, wording: 'kinds-1', source: 'sign-up' },
        [{ path: 'source', code: 'one-of' }],
      ],
      [{ marketing: true, wording: 'kinds-1' }, [{ path: 'wording', code: 'unknown-field' }]],
    ])('refuses the body %j', async (body, fields) => {
      choosesKinds = true;
      expect(await uc.set.execute(alice, body)).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields },
      });
      expect(store.changes).toEqual([]);
    });
  });
});

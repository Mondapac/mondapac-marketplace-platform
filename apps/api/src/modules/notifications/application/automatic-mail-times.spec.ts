import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryAutomaticMails } from '../../../../test/support/automatic-mail-fakes';
import {
  changeTrailOf,
  FakeChangeActors,
  InMemoryAuditTrail,
} from '../../../../test/support/change-trail-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import { automaticMailsBody } from '../presentation/automatic-mail.dto';
import type { AutomaticMailAdminDependencies } from './automatic-mail-switch-flow';
import { ChangeAutomaticMailTimes } from './use-cases/change-automatic-mail-times.use-case';
import { ViewAutomaticMails } from './use-cases/view-automatic-mails.use-case';

// When an admin lets each automatic email go out, on both Market fixtures. Who is mailed after a
// change is in send-automatic-mails.spec.ts; the table's own rules are in the database test.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const DAY = 24;
const KEY = 'notifications.automatic-mail.change-times';
const REASON = 'Customers come back sooner than that';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe.each(['AU', 'ZZ'] as const)('the times of the automatic emails in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const by = (population: 'admin' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id<'Account'>(0xad),
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
  const admin = by('admin');
  let allowed: boolean;
  let clock: FixedClock;
  let mails: MemoryAutomaticMails;
  let audit: InMemoryAuditTrail;
  let stepUp: FakeStepUp;
  let view: ViewAutomaticMails;
  let change: ChangeAutomaticMailTimes;

  beforeEach(() => {
    allowed = true;
    clock = new FixedClock(T0);
    mails = new MemoryAutomaticMails();
    audit = new InMemoryAuditTrail(clock);
    stepUp = new FakeStepUp();
    const unitOfWork = new FakeUnitOfWork();
    const gate = createUseCaseGate(markets, {
      check: () => Promise.resolve(allowed ? { allowed: true } : { allowed: false }),
    } as never);
    const deps = {
      unitOfWork,
      mails,
      stepUp,
      sender: { isIdentified: () => Promise.resolve(true) },
      contacts: { latest: () => Promise.resolve({ version: 1, email: 'help@market.example' }) },
      audit,
      trail: changeTrailOf(unitOfWork, audit, new FakeChangeActors()),
      policy: new ConfigNotificationsPolicy(markets),
      clock,
    } as unknown as AutomaticMailAdminDependencies;
    view = new ViewAutomaticMails(gate, deps);
    change = new ChangeAutomaticMailTimes(gate, deps);
  });
  const set = (
    message: unknown,
    startHours: unknown,
    stopHours: unknown,
    expectedVersion: unknown = 0,
    context = admin,
  ) => change.execute(context, { message, startHours, stopHours, reason: REASON, expectedVersion });
  const notBefore = async (message: 'welcome' | 'coupon-ending' | 'win-back') =>
    (await mails.times(market)).get(message)!.notBefore?.toString();

  it('shows the times of the code with what an admin may set, until they are changed', async () => {
    const page = await view.execute(admin, {});
    if (!page.ok) throw new Error('no page');
    const shown = automaticMailsBody(page.value).messages.map((one) => one.times);
    const never = { version: 0, reason: null, lastChanged: null };
    expect(shown).toEqual([
      { startHours: 1, stopHours: null, minHours: 1, maxHours: 72, ...never },
      { startHours: 72, stopHours: 12, minHours: 6, maxHours: 168, ...never },
      { startHours: 60 * DAY, stopHours: null, minHours: 30 * DAY, maxHours: 180 * DAY, ...never },
    ]);
  });

  it('changes one message with a code for these hours over that version, audited', async () => {
    expect(await set('coupon-ending', 96, 24)).toMatchObject({
      ok: true,
      value: {
        startHours: 96,
        stopHours: 24,
        version: 1,
        reason: REASON,
        lastChanged: { byKind: 'member' },
      },
    });
    expect([stepUp.spent, stepUp.subjects]).toEqual([[KEY], ['coupon-ending:96:24:0']]);
    expect(await set('win-back', 90 * DAY, null)).toMatchObject({ ok: true });
    expect(stepUp.subjects[1]).toBe('win-back:2160:-:0');
    expect(audit.entries[0]).toMatchObject({
      action: 'notifications.automatic-mail.times-changed',
      targetId: 'coupon-ending',
      before: { startHours: 72, stopHours: 12, version: 0 },
      after: { startHours: 96, stopHours: 24, version: 1 },
    });
    expect(JSON.stringify(audit.entries)).not.toContain(REASON);
    const page = await view.execute(admin, {});
    // The change of the times is not a change of the switch.
    expect(page.ok && page.value.messages[1]).toMatchObject({
      version: 0,
      lastChanged: null,
      times: { startHours: 96, version: 1 },
    });
  });

  it('changes nothing without the code, from an old version, or for the hours it has', async () => {
    stepUp.proofs = 0;
    expect(await set('welcome', 5, null)).toMatchObject({
      error: { code: 'second-factor.required', actionKey: KEY },
    });
    expect(await set('welcome', 1, null)).toMatchObject({ value: { version: 0 } });
    expect(audit.entries).toEqual([]);
    stepUp.proofs = 5;
    await set('welcome', 5, null);
    expect(await set('welcome', 6, null)).toMatchObject({
      error: { code: 'notifications.conflict', lastChanged: { byKind: 'member' } },
    });
    expect((await mails.times(market)).get('welcome')).toMatchObject({ startHours: 5, version: 1 });
  });

  it.each([
    ['welcome', 0, null, 'startHours'],
    ['welcome', 73, null, 'startHours'],
    ['welcome', 2, 1, 'stopHours'],
    ['coupon-ending', 169, 12, 'startHours'],
    ['coupon-ending', 72, 5, 'stopHours'],
    ['coupon-ending', 72, null, 'stopHours'],
    ['coupon-ending', 35, 12, 'stopHours'],
    ['win-back', 29 * DAY, null, 'startHours'],
    ['win-back', 181 * DAY, null, 'startHours'],
    ['win-back', 60 * DAY + 1, null, 'startHours'],
    ['win-back', '1440', null, 'startHours'],
  ])('refuses %s from %s to %s', async (message, start, stop, path) => {
    expect(await set(message, start, stop)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: 'range' }] },
    });
    expect(stepUp.spent).toEqual([]);
  });

  it('refuses an unknown message, a bad version, no reason, a customer and no permission', async () => {
    expect(await set('birthday', 5, null)).toMatchObject({
      error: { code: 'notifications.automatic-mail-not-found' },
    });
    expect(await set('welcome', 5, null, '0')).toMatchObject({
      error: { fields: [{ path: 'expectedVersion' }] },
    });
    expect(
      await change.execute(admin, {
        message: 'welcome',
        startHours: 5,
        stopHours: null,
        reason: ' ',
        expectedVersion: 0,
      }),
    ).toMatchObject({ error: { fields: [{ path: 'reason' }] } });
    expect((await set('welcome', 5, null, 0, by('customer'))).ok).toBe(false);
    allowed = false;
    expect((await set('welcome', 5, null)).ok).toBe(false);
    expect(mails.timesOf.size).toBe(0);
  });

  it('keeps from when a customer counts: by the shorter wait, and never earlier again', async () => {
    await set('win-back', 30 * DAY, null);
    expect(await notBefore('win-back')).toBe(T0.subtract({ hours: 30 * DAY }).toString());
    clock.set(T0.add({ hours: DAY }));
    await set('win-back', 90 * DAY, null, 1);
    expect(await notBefore('win-back')).toBe(T0.subtract({ hours: 29 * DAY }).toString());
    await set('win-back', 180 * DAY, null, 2);
    expect(await notBefore('win-back')).toBe(T0.subtract({ hours: 29 * DAY }).toString());

    clock.set(T0);
    // Only the stop moves: earlier passes over nobody new, later the coupons that were too close.
    await set('coupon-ending', 72, 24);
    expect(await notBefore('coupon-ending')).toBeUndefined();
    await set('coupon-ending', 72, 6, 1);
    expect(await notBefore('coupon-ending')).toBe(T0.add({ hours: 24 }).toString());
    await set('coupon-ending', 168, 6, 2);
    expect(await notBefore('coupon-ending')).toBe(T0.add({ hours: 168 }).toString());
    await set('coupon-ending', 48, 6, 3);
    expect(await notBefore('coupon-ending')).toBe(T0.add({ hours: 168 }).toString());
  });
});

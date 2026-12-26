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
import { automaticMailsBody } from '../presentation/automatic-mail.dto';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type { AutomaticMailAdminDependencies } from './automatic-mail-switch-flow';
import { SwitchAutomaticMail } from './use-cases/switch-automatic-mail.use-case';
import { ViewAutomaticMails } from './use-cases/view-automatic-mails.use-case';

// The admin switches of the automatic emails on both Market fixtures: on needs a code for that
// message at that version, off needs none; every change is audited; the page shows numbers only.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const KEY = 'notifications.automatic-mail.switch-on';

describe.each(['AU', 'ZZ'] as const)('the automatic email switches in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const by = (population: 'admin' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
  const admin = by('admin');
  let asked: string[];
  let allowed: boolean;
  let identified: boolean;
  let mails: MemoryAutomaticMails;
  let audit: InMemoryAuditTrail;
  let stepUp: FakeStepUp;
  let view: ViewAutomaticMails;
  let change: SwitchAutomaticMail;

  beforeEach(() => {
    asked = [];
    allowed = true;
    identified = true;
    const clock = new FixedClock(T0);
    mails = new MemoryAutomaticMails();
    audit = new InMemoryAuditTrail(clock);
    stepUp = new FakeStepUp();
    const unitOfWork = new FakeUnitOfWork();
    const gate = createUseCaseGate(markets, {
      check: (_context: unknown, keys: unknown) => {
        asked.push(JSON.stringify(keys));
        return Promise.resolve(allowed ? { allowed: true } : { allowed: false });
      },
    } as never);
    const deps = {
      unitOfWork,
      mails,
      stepUp,
      sender: { isIdentified: () => Promise.resolve(identified) },
      contacts: { latest: () => Promise.resolve({ version: 1, email: 'help@market.example' }) },
      audit,
      trail: changeTrailOf(unitOfWork, audit, new FakeChangeActors()),
      policy: new ConfigNotificationsPolicy(markets),
      clock,
    } as unknown as AutomaticMailAdminDependencies;
    view = new ViewAutomaticMails(gate, deps);
    change = new SwitchAutomaticMail(gate, deps);
  });
  const set = (message: unknown, isOn: unknown, expectedVersion: unknown, context = admin) =>
    change.execute(context, { message, isOn, expectedVersion });

  it('switches on with a code for that message at that version, and off without one', async () => {
    expect(await set('welcome', true, 0)).toEqual({ ok: true, value: { isOn: true, version: 1 } });
    expect([stepUp.spent, stepUp.subjects]).toEqual([[KEY], ['welcome:0']]);
    stepUp.proofs = 0;
    expect(await set('welcome', false, 1)).toMatchObject({ value: { isOn: false, version: 2 } });
    expect(await set('welcome', true, 2)).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: KEY },
    });
    expect((await mails.switches(market)).get('welcome')).toEqual({ isOn: false, version: 2 });

    const page = await view.execute(admin, {});
    if (!page.ok) throw new Error('no page');
    const [welcome, coupon] = page.value.messages;
    expect(welcome).toMatchObject({ message: 'welcome', isOn: false, version: 2 });
    expect(welcome!.lastChanged).not.toBeNull();
    expect(coupon).toEqual({
      message: 'coupon-ending',
      isOn: false,
      version: 0,
      lastChanged: null,
      times: { startHours: 72, stopHours: 12, version: 0, reason: null, lastChanged: null },
      counts: {},
    });
  });

  it('refuses an old version and says who won, and changes nothing for the state it has', async () => {
    await set('win-back', true, 0);
    const late = await set('win-back', true, 0);
    expect(late).toMatchObject({ error: { code: 'notifications.conflict' } });
    expect(late.ok || (late.error as { lastChanged: unknown }).lastChanged).toMatchObject({
      byKind: expect.any(String) as string,
    });
    expect(await set('win-back', true, 1)).toEqual({
      ok: true,
      value: { isOn: true, version: 1 },
    });
    expect(stepUp.spent).toHaveLength(1);
  });

  it('refuses another message, malformed input, a customer and a missing permission', async () => {
    expect(await set('birthday', true, 0)).toMatchObject({
      error: { code: 'notifications.automatic-mail-not-found' },
    });
    for (const [isOn, version] of [
      ['yes', 0],
      [true, -1],
      [true, '0'],
    ]) {
      expect(await set('welcome', isOn, version)).toMatchObject({
        error: { code: 'validation.failed' },
      });
    }
    expect((await set('welcome', true, 0, by('customer'))).ok).toBe(false);
    allowed = false;
    expect((await set('welcome', true, 0)).ok).toBe(false);
    expect((await view.execute(admin, {})).ok).toBe(false);
    expect(asked.some((keys) => keys.includes('notifications.automatic-mail.manage'))).toBe(true);
    expect(asked.some((keys) => keys.includes('notifications.automatic-mail.view'))).toBe(true);
    expect((await mails.switches(market)).size).toBe(0);
  });

  it('counts the mails of the last 30 days without naming anybody', async () => {
    const add = (n: number, state: Parameters<typeof mails.insert>[2], days = 1) =>
      mails.insert(
        market,
        { message: 'win-back', accountId: id<'Account'>(n), occasion: 'x' },
        state,
        T0.subtract({ hours: days * 24 }),
      );
    await add(1, 'sent');
    await add(2, 'sent', 31);
    await add(3, 'no-consent');
    await add(4, 'failed');
    await add(5, 'taken');
    await add(6, 'held-out');
    await add(7, 'weekly-limit');
    const page = await view.execute(admin, {});
    if (!page.ok) throw new Error('no page');
    const body = automaticMailsBody(page.value);
    expect(body).toMatchObject({ mode: code === 'AU' ? 'off' : 'test', days: 30 });
    expect(body.messages[2]).toMatchObject({
      message: 'win-back',
      counts: {
        sent: 1,
        heldOut: 1,
        weeklyLimit: 1,
        noConsent: 1,
        noAddress: 0,
        failed: 1,
        uncertain: 1,
      },
    });
    expect(JSON.stringify(body)).not.toContain('01990000');
    expect(body.senderReady).toBe(true);
    identified = false;
    expect(await view.execute(admin, {})).toMatchObject({ value: { senderReady: false } });
  });
});

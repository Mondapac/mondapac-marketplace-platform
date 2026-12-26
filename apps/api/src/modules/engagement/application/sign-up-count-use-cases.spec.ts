import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { expectSystemOnly } from '../../../../test/support/system-only-denial';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SIGN_UP_STEPS } from '../domain/sign-up-count';
import { FakeLivePopup } from './testing/in-memory-popup-counts';
import { InMemorySignUpCounts } from './testing/in-memory-sign-up-counts';
import { PurgeExpiredSignUpCounts } from './use-cases/purge-expired-sign-up-counts.use-case';
import { RecordSignUpStep } from './use-cases/record-sign-up-step.use-case';

// Counts of the guest sign-up popup (guest sign-up PR 1.2) in memory on both Market fixtures: a step
// is counted per group and screen class on the Clock's UTC day, only for the live version of a
// sign-up form of this Market; Global Privacy Control counts nothing; the body is a closed list of
// closed lists; counts older than 13 months go.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = (n: number): Id<'StorefrontPopup'> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<'StorefrontPopup'>;
};
const FORM = id(0xd1);
const CARD = id(0xd2);
const ELSEWHERE = id(0xd3);

describe.each([['AU'], ['ZZ']] as const)('sign-up popup counts in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = code === 'AU' ? 'ZZ' : 'AU';
  const gate = createUseCaseGate(markets, null);
  const clock = new FixedClock(Temporal.Instant.from('2026-12-22T23:30:00Z'));
  let counts: InMemorySignUpCounts;
  let live: FakeLivePopup;
  let record: RecordSignUpStep;
  let purge: PurgeExpiredSignUpCounts;
  const send = (over: Record<string, unknown> = {}, globalPrivacyControl = false) =>
    record.execute(testCallContext(market, 'anonymous'), {
      body: { popupId: FORM, versionNo: 2, arm: 'A', device: 'phone', step: 'reached', ...over },
      globalPrivacyControl,
    });
  const stored = () => Object.fromEntries(counts.counts);

  beforeEach(() => {
    clock.set(Temporal.Instant.from('2026-12-22T23:30:00Z'));
    counts = new InMemorySignUpCounts();
    live = new FakeLivePopup();
    live.serve(code, FORM, 2);
    live.serve(code, CARD, 2);
    live.serve(other, ELSEWHERE, 2);
    live.signUpForms.add(FORM).add(ELSEWHERE);
    const deps = {
      unitOfWork: new FakeUnitOfWork(),
      signUpCounts: counts,
      livePopup: live,
      clock,
    };
    record = new RecordSignUpStep(gate, deps);
    purge = new PurgeExpiredSignUpCounts(gate, deps);
  });

  it('counts every step per group and screen class on the UTC day of the Clock', async () => {
    for (const step of SIGN_UP_STEPS) {
      expect(await send({ step })).toEqual({ ok: true, value: { recorded: true } });
    }
    await send({ arm: 'B', step: 'shown' });
    clock.set(Temporal.Instant.from('2026-12-23T00:00:00Z'));
    await send({ device: 'desktop' });
    await send({ device: 'desktop' });
    expect(stored()).toEqual({
      ...Object.fromEntries(SIGN_UP_STEPS.map((s) => [`${code}|2026-12-22|A|phone|${s}`, 1])),
      [`${code}|2026-12-22|B|phone|shown`]: 1,
      [`${code}|2026-12-23|A|desktop|reached`]: 2,
    });
  });

  it('skips another version, another look, an unknown popup and another Market’s', async () => {
    for (const over of [
      { versionNo: 1 },
      { popupId: CARD },
      { popupId: ELSEWHERE },
      { popupId: id(9) },
    ]) {
      expect(await send(over)).toEqual({ ok: true, value: { recorded: false } });
    }
    expect(stored()).toEqual({});
  });

  it('counts nothing with Global Privacy Control, and reads nothing', async () => {
    expect(await send({}, true)).toEqual({ ok: true, value: { recorded: false } });
    expect(stored()).toEqual({});
    expect(live.asked).toEqual([]);
  });

  it('refuses a missing or unknown value by the name of its field, with the header too', async () => {
    for (const [over, path, problem] of [
      [{ arm: 'C' }, 'arm', 'one-of'],
      [{ arm: undefined }, 'arm', 'required'],
      [{ arm: ['A'] }, 'arm', 'one-of'],
      [{ step: 'code_requested' }, 'step', 'one-of'],
      [{ device: 'tablet' }, 'device', 'one-of'],
      [{ versionNo: 0 }, 'versionNo', 'range'],
      [{ versionNo: '2' }, 'versionNo', 'range'],
      [{ popupId: 'x' }, 'popupId', 'format'],
    ] as const) {
      for (const gpc of [false, true]) {
        const refused = await send(over, gpc);
        expect(refused).toMatchObject({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path, code: problem }] },
        });
      }
    }
  });

  it('purges the days older than 13 months, for the system only', async () => {
    clock.set(Temporal.Instant.from('2025-11-21T10:00:00Z'));
    await send();
    clock.set(Temporal.Instant.from('2025-11-22T10:00:00Z'));
    await send();
    clock.set(Temporal.Instant.from('2026-12-22T10:00:00Z'));
    const system = testCallContext(market, 'system');
    expect(await purge.execute(system, {})).toEqual({ ok: true, value: { signUpCounts: 1 } });
    expect(Object.keys(stored())).toEqual([`${code}|2025-11-22|A|phone|reached`]);
    await expectSystemOnly(code, (context) => purge.execute(context, {}));
  });
});

import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { STOREFRONT_POPUP_READ } from '../../storefront';
import type { PopupDevice, PopupEventType } from '../domain/popup-count';
import type { PopupCountDependencies } from './popup-count-flow';
import { FakeLivePopup, InMemoryPopupCounts } from './testing/in-memory-popup-counts';
import { PurgeExpiredPopupCounts } from './use-cases/purge-expired-popup-counts.use-case';
import { RecordPopupEvent } from './use-cases/record-popup-event.use-case';
import { ViewPopupStats } from './use-cases/view-popup-stats.use-case';

// Popup counts (popup upgrade PR 2.1) in memory on both Market fixtures: an event is counted only
// for the version storefront says is live now in this Market; each screen class keeps its own row;
// Global Privacy Control counts nothing; the day is the UTC day of the Clock; a Market never sees
// another's counts; counts older than 13 months are purged; only an admin holding
// storefront.popup.read reads them, one entry per asked popup.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T23:30:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const EID = id<'StorefrontPopup'>(0xd1);
const FREE = id<'StorefrontPopup'>(0xd2);
const ELSEWHERE = id<'StorefrontPopup'>(0xd3);
const ANALYST = id<'Account'>(0xc1);
const EDITOR = id<'Account'>(0xc2);
const day = (value: string) => Temporal.PlainDate.from(value);

describe.each([['AU'], ['ZZ']] as const)('popup counts in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const anonymous = testCallContext(market, 'anonymous');
  const system = testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, {
    check: (context: CallContext, declaration: AccessDeclaration) => {
      const actor = context.actor;
      const held = actor.kind === 'authenticated' && actor.accountId === ANALYST;
      const rule = declaration.rule;
      const allowed =
        rule.kind !== 'permissions' ||
        (held && rule.allOf.every((key) => key === STOREFRONT_POPUP_READ.key));
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const admin = (accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      `pu-${accountId.slice(-4)}-abcd`,
    );

  let clock: FixedClock;
  let counts: InMemoryPopupCounts;
  let live: FakeLivePopup;
  let record: RecordPopupEvent;
  let purge: PurgeExpiredPopupCounts;
  let stats: ViewPopupStats;
  const body = (over: Record<string, unknown> = {}) => ({
    popupId: EID,
    versionNo: 2,
    device: 'phone',
    type: 'shown',
    ...over,
  });
  const send = (over: Record<string, unknown> = {}, globalPrivacyControl = false) =>
    record.execute(anonymous, { body: body(over), globalPrivacyControl });
  const rows = () =>
    [...counts.rows.values()].map((row) => [
      row.marketId,
      row.popupId,
      row.day,
      row.device,
      row.shown,
      row.used,
      row.closed,
    ]);

  beforeEach(() => {
    clock = new FixedClock(T0);
    counts = new InMemoryPopupCounts();
    live = new FakeLivePopup();
    live.serve(code, EID, 2);
    live.serve(other.marketId, ELSEWHERE, 2);
    const deps: PopupCountDependencies = {
      unitOfWork: new FakeUnitOfWork(),
      popupCounts: counts,
      livePopup: live,
      clock,
    };
    record = new RecordPopupEvent(gate, deps);
    purge = new PurgeExpiredPopupCounts(gate, deps);
    stats = new ViewPopupStats(gate, deps);
  });

  it('counts each kind of event per screen class on the UTC day of the Clock', async () => {
    expect(await send()).toEqual({ ok: true, value: { recorded: true } });
    await send();
    await send({ type: 'used' });
    await send({ device: 'desktop' });
    clock.set(Temporal.Instant.from('2026-12-23T00:00:00Z'));
    await send({ type: 'closed' });
    expect(rows()).toEqual([
      [code, EID, '2026-12-22', 'phone', 2, 1, 0],
      [code, EID, '2026-12-22', 'desktop', 1, 0, 0],
      [code, EID, '2026-12-23', 'phone', 0, 0, 1],
    ]);
  });

  it('skips, with no sign but the route’s own log, any version that is not live here', async () => {
    for (const over of [
      { versionNo: 1 },
      { versionNo: 3 },
      { popupId: FREE },
      // Live in the other Market only.
      { popupId: ELSEWHERE },
    ]) {
      expect(await send(over)).toEqual({ ok: true, value: { recorded: false } });
    }
    expect(rows()).toEqual([]);
  });

  it('counts nothing, and asks storefront nothing, with Global Privacy Control', async () => {
    expect(await send({}, true)).toEqual({ ok: true, value: { recorded: false } });
    expect(rows()).toEqual([]);
    expect(live.asked).toEqual([]);
  });

  it('refuses a malformed body, with or without Global Privacy Control, naming fields only', async () => {
    const refused = { popupId: 'x', versionNo: '2', device: 'tablet', type: 'hover' };
    for (const privacy of [true, false]) {
      expect(await send(refused, privacy)).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'popupId', code: 'format' },
            { path: 'versionNo', code: 'range' },
            { path: 'device', code: 'one-of' },
            { path: 'type', code: 'one-of' },
          ],
        },
      });
    }
    for (const versionNo of [0, 101, 1.5, Number.NaN, null]) {
      expect((await send({ versionNo })).ok).toBe(false);
    }
    expect(await record.execute(anonymous, { body: {}, globalPrivacyControl: false })).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: ['popupId', 'versionNo', 'device', 'type'].map((path) => ({
          path,
          code: 'required',
        })),
      },
    });
    expect(live.asked).toEqual([]);
  });

  const seed = async (
    where: typeof market,
    on: string,
    device: PopupDevice,
    popupId: Id<'StorefrontPopup'>,
    ...types: PopupEventType[]
  ) => {
    for (const type of types) await counts.add(where, day(on), T0, { popupId, device, type });
  };

  it('purges counts older than 13 months, in this Market only', async () => {
    await seed(market, '2025-11-21', 'phone', EID, 'shown');
    await seed(market, '2025-11-22', 'phone', EID, 'shown');
    await seed(other, '2025-11-21', 'phone', EID, 'shown');
    expect(await purge.execute(system, {})).toEqual({ ok: true, value: { popupCounts: 1 } });
    expect(rows().map((row) => [row[0], row[2]])).toEqual([
      [code, '2025-11-22'],
      [other.marketId, '2025-11-21'],
    ]);
    expect((await purge.execute(anonymous, {})).ok).toBe(false);
  });

  describe('admin read', () => {
    const query = (ids: string, from = '2026-12-01', to = '2026-12-31') => ({
      query: { ids, from, to },
    });
    const zero = { shown: 0, used: 0, closed: 0 };

    it('answers one entry per asked popup, in the order asked, with zeros for none', async () => {
      await seed(market, '2026-12-21', 'phone', EID, 'shown', 'shown', 'used');
      await seed(market, '2026-12-21', 'desktop', EID, 'shown', 'closed');
      await seed(market, '2026-12-20', 'desktop', EID, 'shown');
      await seed(market, '2026-11-30', 'phone', EID, 'shown');
      await seed(other, '2026-12-21', 'phone', ELSEWHERE, 'shown');
      const result = await stats.execute(admin(ANALYST), query(`${ELSEWHERE},${EID},${ELSEWHERE}`));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.popups).toEqual([
        // Another Market's counts are never read: zeros, as for a popup never shown.
        { popupId: ELSEWHERE, ...zero, phone: zero, desktop: zero, days: [] },
        {
          popupId: EID,
          shown: 4,
          used: 1,
          closed: 1,
          phone: { shown: 2, used: 1, closed: 0 },
          desktop: { shown: 2, used: 0, closed: 1 },
          days: [
            {
              day: day('2026-12-20'),
              ...zero,
              shown: 1,
              phone: zero,
              desktop: { ...zero, shown: 1 },
            },
            {
              day: day('2026-12-21'),
              shown: 3,
              used: 1,
              closed: 1,
              phone: { shown: 2, used: 1, closed: 0 },
              desktop: { shown: 1, used: 0, closed: 1 },
            },
          ],
        },
      ]);
    });

    it('is only for an admin holding storefront.popup.read', async () => {
      expect(await stats.execute(admin(EDITOR), query(EID))).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect((await stats.execute(anonymous, query(EID))).ok).toBe(false);
    });

    it.each([
      [
        { ids: EID, from: '2026-12-01' },
        { path: 'to', code: 'required' },
      ],
      [
        { ids: 'x', from: '2026-12-01', to: '2026-12-02' },
        { path: 'ids', code: 'format' },
      ],
      [
        {
          ids: Array.from({ length: 101 }, (_, n) => id(0x1000 + n)).join(','),
          from: '2026-12-01',
          to: '2026-12-02',
        },
        { path: 'ids', code: 'too-many' },
      ],
      [
        { ids: EID, from: '2026-12-02', to: '2026-12-01' },
        { path: 'to', code: 'before-from' },
      ],
      [
        { ids: EID, from: '2026-08-31', to: '2026-12-01' },
        { path: 'to', code: 'span-too-long' },
      ],
      [
        { ids: EID, from: '2026-12-01', to: '2026-12-02', page: 'x' },
        { path: '', code: 'unknown-field' },
      ],
      [
        { ids: [EID, FREE], from: '2026-12-01', to: '2026-12-02' },
        { path: 'ids', code: 'type' },
      ],
    ])('refuses a wrong query (%#)', async (input, problem) => {
      expect(await stats.execute(admin(ANALYST), { query: input })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [problem] },
      });
    });

    it('takes 100 popups over 92 days', async () => {
      const hundred = Array.from({ length: 100 }, (_, n) => id(0x1000 + n)).join(',');
      expect(
        (await stats.execute(admin(ANALYST), query(hundred, '2026-10-01', '2026-12-31'))).ok,
      ).toBe(true);
    });
  });
});

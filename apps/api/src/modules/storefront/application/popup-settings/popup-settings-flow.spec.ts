import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import type { PopupSettingsDependencies } from '../storefront-dependencies';
import { SaveStorefrontPopupSettings } from '../use-cases/save-popup-settings.use-case';
import { TurnStorefrontPopupsOff } from '../use-cases/turn-popups-off.use-case';
import { TurnStorefrontPopupsOn } from '../use-cases/turn-popups-on.use-case';
import { ViewStorefrontPopupSettings } from '../use-cases/view-popup-settings.use-case';
import { MemoryPopupSettingsStore } from './memory-popup-settings-store';
import {
  savePopupRules,
  turnPopupsOff,
  turnPopupsOn,
  viewPopupSettings,
} from './popup-settings-flow';

const T0 = Temporal.Instant.from('2026-12-24T00:00:00Z');

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('popup settings in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(otherCode, 'default');
  const account = (() => {
    const parsed = parseId('01990000-0000-7000-8000-0000000000ed');
    if (!parsed.ok) throw new Error('bad id');
    return parsed.value as Id<'Account'>;
  })();
  const contextIn = (target: MarketContext, population: 'admin' | 'customer' = 'admin') =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId: account,
        sessionId: account as unknown as Id<'Session'>,
        sellerId: null,
      }),
      `popset-${target.marketId.toLowerCase()}-abcdef`,
    );
  const admin = contextIn(market);

  let store: MemoryPopupSettingsStore;
  let audit: unknown[];
  let deps: PopupSettingsDependencies;
  beforeEach(() => {
    store = new MemoryPopupSettingsStore();
    audit = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      popupSettings: store,
      audit: {
        record: (_context: CallContext, entry: unknown) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      clock: new FixedClock(T0),
    };
  });
  const rules = (over: object = {}) => ({
    expectedVersion: 0,
    restDays: 5,
    holdWithCart: true,
    ...over,
  });

  it('is on with 2 days of rest before the first change', async () => {
    expect(await viewPopupSettings(deps, admin)).toEqual({
      ok: true,
      value: { version: 0, changedAt: null, enabled: true, restDays: 2, holdWithCart: false },
    });
  });

  it('saves the rules, audits the values and leaves the other Market as it was', async () => {
    expect(await savePopupRules(deps, admin, rules())).toEqual({
      ok: true,
      value: { version: 1, changedAt: T0, enabled: true, restDays: 5, holdWithCart: true },
    });
    expect(audit).toEqual([
      expect.objectContaining({
        action: 'storefront.popup-settings.changed',
        before: { version: 0, enabled: true, restDays: 2, holdWithCart: false },
        after: { version: 1, enabled: true, restDays: 5, holdWithCart: true },
      }),
    ]);
    const theirs = await viewPopupSettings(deps, contextIn(other));
    expect(theirs.ok && theirs.value.version).toBe(0);
  });

  it('writes and audits nothing when nothing changes', async () => {
    const same = await savePopupRules(deps, admin, rules({ restDays: 2, holdWithCart: false }));
    expect(same.ok && same.value.version).toBe(0);
    await turnPopupsOn(deps, admin, { expectedVersion: 0 });
    expect(store.versions.size).toBe(0);
    expect(audit).toEqual([]);
  });

  it.each([
    [{ restDays: -1 }, 'restDays', 'range'],
    [{ restDays: 31 }, 'restDays', 'range'],
    [{ restDays: 1.5 }, 'restDays', 'range'],
    [{ restDays: undefined }, 'restDays', 'required'],
    [{ holdWithCart: 'yes' }, 'holdWithCart', 'type'],
    [{ expectedVersion: undefined }, 'expectedVersion', 'required'],
    [{ enabled: false }, 'enabled', 'unknown-field'],
  ])('refuses %j', async (over, path, problem) => {
    expect(await savePopupRules(deps, admin, rules(over))).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: problem }] },
    });
  });

  it('accepts both ends of the rest', async () => {
    for (const [index, restDays] of [0, 30].entries()) {
      const saved = await savePopupRules(deps, admin, rules({ expectedVersion: index, restDays }));
      expect(saved.ok && saved.value.restDays).toBe(restDays);
    }
  });

  it('refuses a save or a turn-on from an older version, never a turn-off', async () => {
    await savePopupRules(deps, admin, rules());
    const conflict = { ok: false, error: { code: 'storefront.conflict' } };
    expect(await savePopupRules(deps, admin, rules({ restDays: 9 }))).toEqual(conflict);
    const off = await turnPopupsOff(deps, admin);
    expect(off.ok && off.value).toMatchObject({ version: 2, enabled: false, restDays: 5 });
    expect(await turnPopupsOn(deps, admin, { expectedVersion: 1 })).toEqual(conflict);
    const on = await turnPopupsOn(deps, admin, { expectedVersion: 2 });
    expect(on.ok && on.value).toMatchObject({ version: 3, enabled: true, restDays: 5 });
  });

  it('turns off even when another change takes the next version meanwhile', async () => {
    jest.spyOn(store, 'append').mockResolvedValueOnce(false);
    const off = await turnPopupsOff(deps, admin);
    expect(off.ok && off.value).toMatchObject({ enabled: false, version: 1 });
  });

  it('refuses anyone who is no admin, and says so when the store fails', async () => {
    const denied = { ok: false, error: { code: 'access.denied' } };
    const buyer = contextIn(market, 'customer');
    expect(await viewPopupSettings(deps, buyer)).toEqual(denied);
    expect(await savePopupRules(deps, buyer, rules())).toEqual(denied);
    expect(await turnPopupsOff(deps, buyer)).toEqual(denied);
    jest.spyOn(store, 'latest').mockRejectedValue(new Error('down'));
    const down = { ok: false, error: { code: 'access.unavailable' } };
    expect(await viewPopupSettings(deps, admin)).toEqual(down);
    expect(await turnPopupsOff(deps, admin)).toEqual(down);
  });
});

it('asks the pause key to turn popups off and the approve key for every other change', () => {
  const keys = [
    ViewStorefrontPopupSettings,
    TurnStorefrontPopupsOff,
    TurnStorefrontPopupsOn,
    SaveStorefrontPopupSettings,
  ].map(({ access }) => access.rule);
  expect(keys).toEqual(
    ['read', 'pause', 'approve', 'approve'].map((key) => ({
      kind: 'permissions',
      allOf: [`storefront.popup.${key}`],
    })),
  );
});

import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import type { MenuCategory } from '../../domain/link-targets';
import type { SearchSettingsDependencies } from '../storefront-dependencies';
import { MemorySearchSettingsStore } from './memory-search-settings-store';
import {
  saveSearchSettings,
  viewPublicSearchSettings,
  viewSearchSettings,
} from './search-settings-flow';

const T0 = Temporal.Instant.from('2026-12-23T00:00:00Z');
const FRESH = '01990000-0000-7000-8000-0000000000c1';
const HIDDEN = '01990000-0000-7000-8000-0000000000c2';
const word = (text: string) => ({ kind: 'word', text });
const category = (id: string) => ({ kind: 'category', id });

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('site search settings in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(otherCode, 'default');
  const account = (() => {
    const parsed = parseId('01990000-0000-7000-8000-0000000000ed');
    if (!parsed.ok) throw new Error('bad id');
    return parsed.value as Id<'Account'>;
  })();
  const contextIn = (
    target: MarketContext,
    population: 'admin' | 'customer' = 'admin',
  ): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId: account,
        sessionId: account as unknown as Id<'Session'>,
        sellerId: null,
      }),
      `search-${target.marketId.toLowerCase()}-abcdef`,
    );
  const buyer = contextIn(market, 'customer');

  let store: MemorySearchSettingsStore;
  let audit: unknown[];
  let tree: readonly MenuCategory[] | null;
  let asked: (string | undefined)[];
  let deps: SearchSettingsDependencies;

  beforeEach(() => {
    store = new MemorySearchSettingsStore();
    audit = [];
    asked = [];
    tree = [
      { id: FRESH, parentId: null, slug: 'fresh', name: 'Fresh', inMenu: true },
      { id: HIDDEN, parentId: null, slug: 'hidden', name: 'Hidden', inMenu: false },
    ];
    const unused = () => Promise.reject(new Error('not asked here'));
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      searchSettings: store,
      audit: {
        record: (_context: CallContext, entry: unknown) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      clock: new FixedClock(T0),
      blockedWords: { termsFor: () => ['forbidden'] },
      menuTargets: {
        categories: (_context, language) => {
          asked.push(language);
          return Promise.resolve(tree);
        },
        publishedProducts: unused,
        sellers: unused,
        brands: unused,
      },
    };
  });

  const save = (popular: unknown, expectedVersion = 0, target = market) =>
    saveSearchSettings(deps, contextIn(target), { expectedVersion, document: { popular } });

  it('is empty before the first save, for the admin and for buyers', async () => {
    const admin = await viewSearchSettings(deps, contextIn(market));
    expect(admin.ok && admin.value).toMatchObject({
      version: 0,
      changedAt: null,
      document: { popular: [] },
      limits: { popular: 12, wordMin: 2, wordMax: 40 },
    });
    asked = [];
    expect(await viewPublicSearchSettings(deps, buyer, {})).toEqual({
      ok: true,
      value: { popular: [] },
    });
    // Catalog is not asked when no category was chosen.
    expect(asked).toEqual([]);
  });

  it('saves, audits once with no word in the audit, and shows buyers the list at once', async () => {
    const saved = await save([word('lamb'), category(FRESH), category(HIDDEN)]);
    expect(saved.ok && saved.value).toMatchObject({
      version: 1,
      categories: [
        { id: FRESH, name: 'Fresh', inMenu: true },
        { id: HIDDEN, name: 'Hidden', inMenu: false },
      ],
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'storefront.search-settings.changed',
      after: { version: 1, changed: ['popular'] },
    });
    expect(JSON.stringify(audit)).not.toContain('lamb');
    expect(await viewPublicSearchSettings(deps, buyer, { language: 'fa' })).toEqual({
      ok: true,
      value: { popular: [word('lamb'), { kind: 'category', name: 'Fresh', href: '/c/fresh' }] },
    });
    expect(asked.at(-1)).toBe('fa');
    // The other Market has its own settings.
    expect(await viewPublicSearchSettings(deps, contextIn(other, 'customer'), {})).toEqual({
      ok: true,
      value: { popular: [] },
    });
  });

  it('ignores a language that is no language code', async () => {
    await save([category(FRESH)]);
    for (const language of ['../x', ['fa'], 7]) {
      await viewPublicSearchSettings(deps, buyer, { language });
      expect(asked.at(-1)).toBeUndefined();
    }
  });

  it('keeps the words when catalog cannot answer', async () => {
    await save([category(FRESH), word('lamb')]);
    tree = null;
    expect(await viewPublicSearchSettings(deps, buyer, {})).toEqual({
      ok: true,
      value: { popular: [word('lamb')] },
    });
    const admin = await viewSearchSettings(deps, contextIn(market));
    expect(admin.ok && admin.value.categories).toBeNull();
  });

  it('refuses a stale version and writes nothing for the same document', async () => {
    await save([word('lamb')]);
    expect(await save([word('beef')])).toEqual({
      ok: false,
      error: { code: 'storefront.conflict' },
    });
    const same = await save([word('lamb')], 1);
    expect(same.ok && same.value.version).toBe(1);
    expect(audit).toHaveLength(1);
  });

  it('is a conflict when another admin wins the race for the next version', async () => {
    store.append = () => Promise.resolve(false);
    expect(await save([word('lamb')])).toEqual({
      ok: false,
      error: { code: 'storefront.conflict' },
    });
    expect(audit).toEqual([]);
  });

  it('warns of a blocked word but saves it', async () => {
    const saved = await save([word('lamb'), word('forbidden fruit')]);
    expect(saved.ok && saved.value).toMatchObject({
      version: 1,
      blockedFields: ['popular[1].text'],
    });
  });

  it('refuses a bad document with its paths, and any other field', async () => {
    expect(await save([word('lamb'), word('LAMB')])).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [{ path: 'document.popular[1]', code: 'duplicate' }],
      },
    });
    const extra = await saveSearchSettings(deps, contextIn(market), {
      expectedVersion: 0,
      document: { popular: [] },
      marketId: otherCode,
    });
    expect(extra).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    expect(store.versions.size).toBe(0);
  });

  it('refuses anyone who is not an admin', async () => {
    const denied = { ok: false, error: { code: 'access.denied' } };
    expect(await viewSearchSettings(deps, buyer)).toEqual(denied);
    expect(
      await saveSearchSettings(deps, buyer, { expectedVersion: 0, document: { popular: [] } }),
    ).toEqual(denied);
  });

  it('answers unavailable when the store fails', async () => {
    store.latest = () => Promise.reject(new Error('down'));
    const unavailable = { ok: false, error: { code: 'access.unavailable' } };
    expect(await viewSearchSettings(deps, contextIn(market))).toEqual(unavailable);
    expect(await save([word('lamb')])).toEqual(unavailable);
    expect(await viewPublicSearchSettings(deps, buyer, {})).toEqual(unavailable);
  });
});

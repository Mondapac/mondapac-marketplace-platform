import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MarketLanguageRecord } from '../application/ports/market-language.repository';
import { InMemoryMarketLanguages } from '../application/testing/in-memory-market-languages';
import type { LanguageState } from '../domain/market-language';
import { ConfigMarketDefaultLanguage } from './config-market-default-language';
import { CachedMarketLocales } from './cached-market-locales';

// The synchronous snapshot other modules read (ADR-0057, build phase 3b): the default first, Draft
// languages only for writing, Published ones for reading, the last answer kept when the store fails.

const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-06T02:00:00Z');
const uuid = (n: number): string => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

function row(language: string, state: LanguageState, n: number): MarketLanguageRecord {
  const parsed = parseId(uuid(n));
  if (!parsed.ok) throw new Error('bad id');
  return {
    id: parsed.value as Id<'MarketLanguage'>,
    language,
    state,
    version: 1,
    firstPublishedAt: null,
    addedAt: T0,
    updatedAt: T0,
  };
}

describe.each([['AU'], ['ZZ']] as const)('market locales snapshot of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const defaultLanguage = registry.get(market.marketId).defaultLocale;
  const configured = registry.get(market.marketId).supportedLocales;
  const store = new InMemoryMarketLanguages();
  const snapshot = new CachedMarketLocales(
    {
      unitOfWork: new FakeUnitOfWork(),
      languages: store,
      defaults: new ConfigMarketDefaultLanguage(registry),
    },
    { all: () => [market] },
    (m) => registry.get(m.marketId).supportedLocales,
  );

  beforeEach(() => {
    store.rows.clear();
    store.failing = false;
  });

  it('answers the default language alone before the first read', () => {
    expect(snapshot.writable(market)).toEqual([defaultLanguage, ...configured].filter(unique));
    expect(snapshot.published(market)).toEqual([defaultLanguage]);
  });

  it('lets Draft languages be written in and only Published ones be read', async () => {
    store.rows.set(market.marketId, [row('fa', 'published', 1), row('ar', 'draft', 2)]);
    await snapshot.refresh();
    expect(snapshot.writable(market)).toEqual(
      [defaultLanguage, 'fa', 'ar', ...configured].filter(unique),
    );
    expect(snapshot.published(market)).toEqual([defaultLanguage, 'fa'].filter(unique));
  });

  it('leaves a turned-off language out of both lists', async () => {
    store.rows.set(market.marketId, [row('fa', 'turned-off', 1)]);
    await snapshot.refresh();
    expect(snapshot.writable(market)).toEqual([defaultLanguage, ...configured].filter(unique));
    expect(snapshot.published(market)).toEqual([defaultLanguage]);
  });

  it('keeps its last answer when the store cannot be read', async () => {
    store.rows.set(market.marketId, [row('fa', 'published', 1)]);
    await snapshot.refresh();
    const before = snapshot.published(market);
    store.failing = true;
    await snapshot.refresh();
    expect(snapshot.published(market)).toEqual(before);
  });
});

function unique(value: string, index: number, all: readonly string[]): boolean {
  return all.indexOf(value) === index;
}

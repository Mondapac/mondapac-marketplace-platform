import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../test/support/test-config';
import { loadMarketConfigs } from '../market-config/market-config';
import { MarketRegistry } from '../market-config/market-registry';
import { ContentFilter } from './content-filter';
import { LiveBlockedWords, type LiveBlockedWord } from './live-blocked-words';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const entry = (
  word: string,
  catalogue: LiveBlockedWord['actions']['catalogue'],
  reviews: LiveBlockedWord['actions']['reviews'],
  assistant: LiveBlockedWord['actions']['assistant'],
): LiveBlockedWord => ({ word, actions: { catalogue, reviews, assistant } });

describe.each([['AU'], ['ZZ']] as const)('the live blocked words of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const starter = config.contentFilter?.blockedTerms ?? [];
  const reviewsStarter = [
    ...new Set([...starter, ...(config.reviews?.autoChecks.blockedTerms ?? [])]),
  ];

  it("answers the Market file's list before the first snapshot", () => {
    const live = new LiveBlockedWords(markets);
    expect(live.version(market)).toBeNull();
    expect(live.terms(market, 'catalogue')).toEqual(starter);
    expect(live.terms(market, 'reviews')).toEqual(reviewsStarter);
    expect(live.terms(market, 'assistant')).toEqual(starter);
    // The same array each time, so the compiled matcher is kept.
    expect(live.terms(market, 'catalogue')).toBe(live.terms(market, 'catalogue'));
  });

  it("lists in each area the words whose category's action there is not off", () => {
    const live = new LiveBlockedWords(markets);
    live.publish(market, {
      version: 'v1',
      seeded: true,
      words: [
        entry('swear', 'refuse', 'hold', 'refuse'),
        entry('party', 'refuse', 'hold', 'hold'),
        entry('shrine', 'hold', 'hold', 'off'),
        entry('quiet', 'off', 'off', 'off'),
      ],
    });
    expect(live.version(market)).toBe('v1');
    expect(live.terms(market, 'catalogue')).toEqual(['swear', 'party', 'shrine']);
    expect(live.terms(market, 'reviews')).toEqual(['swear', 'party', 'shrine']);
    expect(live.terms(market, 'assistant')).toEqual(['swear', 'party']);
    // Hold refuses where the area has no review queue (owner decision Q5).
    const filter = new ContentFilter(markets, live);
    expect(filter.isBlocked(market, 'a shrine here')).toBe(true);
    expect(filter.isBlocked(market, 'be quiet')).toBe(false);
    // Seeded: the Market file's words count only when they are in the list.
    for (const term of starter) expect(filter.isBlocked(market, term)).toBe(false);
  });

  it("adds the Market file's list while the Market is not seeded", () => {
    const live = new LiveBlockedWords(markets);
    live.publish(market, {
      version: 'v1',
      seeded: false,
      words: [entry('swear', 'refuse', 'hold', 'off')],
    });
    expect(live.terms(market, 'catalogue')).toEqual([...starter, 'swear']);
    expect(live.terms(market, 'assistant')).toEqual(starter);
  });

  it('keeps the arrays of a version, and takes a new version', () => {
    const live = new LiveBlockedWords(markets);
    const first = {
      version: 'v1',
      seeded: true,
      words: [entry('swear', 'refuse', 'hold', 'refuse')],
    };
    live.publish(market, first);
    const terms = live.terms(market, 'catalogue');
    live.publish(market, { ...first, words: [] });
    // Same version, same list: nothing read again.
    expect(live.terms(market, 'catalogue')).toBe(terms);
    live.publish(market, { version: 'v2', seeded: true, words: [] });
    expect(live.terms(market, 'catalogue')).toEqual([]);
  });

  it('keeps each Market to its own list', () => {
    const live = new LiveBlockedWords(markets);
    live.publish(market, {
      version: 'v1',
      seeded: true,
      words: [entry('swear', 'refuse', 'hold', 'refuse')],
    });
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    expect(live.terms(other, 'catalogue')).not.toContain('swear');
  });

  it('names the categories of the words a text holds (phase 4)', () => {
    const live = new LiveBlockedWords(markets);
    const political = '11111111-1111-4111-8111-111111111111';
    const profanity = '22222222-2222-4222-8222-222222222222';
    expect(live.categoriesIn(market, 'reviews', 'a party here')).toEqual([]);
    live.publish(market, {
      version: 'v1',
      seeded: true,
      categories: [
        { id: political, names: { en: 'Political', fa: 'سیاسی' } },
        { id: profanity, names: { en: 'Profanity' } },
      ],
      words: [
        { ...entry('party', 'refuse', 'hold', 'hold'), categoryId: political },
        { ...entry('swear', 'refuse', 'hold', 'refuse'), categoryId: profanity },
        { ...entry('quiet', 'off', 'off', 'off'), categoryId: political },
      ],
    });
    expect(live.categoriesIn(market, 'reviews', 'a party here')).toEqual([political]);
    expect(live.categoriesIn(market, 'reviews', 'Swear at the PARTY')).toEqual([
      political,
      profanity,
    ]);
    // A word whose category is off in the area names nothing there.
    expect(live.categoriesIn(market, 'reviews', 'be quiet')).toEqual([]);
    expect(live.categoriesIn(market, 'reviews', '')).toEqual([]);
    expect(live.categoryName(market, political, 'fa')).toBe('سیاسی');
    expect(live.categoryName(market, profanity, 'fa')).toBe('Profanity');
    expect(live.categoryName(market, '33333333-3333-4333-8333-333333333333', 'en')).toBeNull();
  });
});

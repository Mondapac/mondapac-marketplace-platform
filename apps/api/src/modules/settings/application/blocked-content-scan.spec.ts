import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CallContext } from '@mondapac/shared-kernel';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import {
  BlockedContentScanSources,
  type BlockedContentScanSource,
} from '../../../platform/content-filter/blocked-content-scan';
import { ContentFilter } from '../../../platform/content-filter/content-filter';
import { LiveBlockedWords } from '../../../platform/content-filter/live-blocked-words';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { scanBlockedContent } from './blocked-content-scan';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each([['AU'], ['ZZ']] as const)('scan existing content in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context = { market } as unknown as CallContext;

  function setup() {
    const live = new LiveBlockedWords(markets);
    live.publish(market, {
      version: 'v1',
      seeded: true,
      words: [
        {
          word: 'swear',
          categoryId: 'c1',
          actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'refuse' },
        },
        {
          word: 'quiet',
          categoryId: 'c2',
          actions: { catalogue: 'off', reviews: 'hold', assistant: 'off' },
        },
      ],
      categories: [
        { id: 'c1', names: { en: 'Profanity', fa: 'ناسزا' } },
        { id: 'c2', names: { en: 'Political' } },
      ],
    });
    const texts = new Map([
      ['a1', 'a SWEAR here'],
      ['a2', 'a quiet place'],
      ['a3', 'clean text'],
    ]);
    const source: BlockedContentScanSource = {
      kind: 'thing',
      label: 'Things',
      scan: (_market, check, after, limit) => {
        const ids = [...texts.keys()].filter((id) => after === null || id > after).slice(0, limit);
        return Promise.resolve({
          scanned: ids.length,
          hits: ids.flatMap((id) => {
            const categoryIds = check(texts.get(id)!);
            return categoryIds === null
              ? []
              : [{ kind: 'thing', recordId: id, field: 'text', categoryIds }];
          }),
          next: null,
        });
      },
    };
    const sources = new BlockedContentScanSources();
    sources.register(source);
    const unitOfWork = {
      run: async (_market: unknown, work: () => Promise<unknown>) => work(),
    } as unknown as UnitOfWork;
    return { deps: { unitOfWork, sources, filter: new ContentFilter(markets, live), live } };
  }

  it('lists the sources when none is asked for', async () => {
    const { deps } = setup();
    const result = await scanBlockedContent(deps, context, {});
    expect(result).toEqual({
      ok: true,
      value: { sources: [{ kind: 'thing', label: 'Things' }], page: null },
    });
  });

  it('answers the records that hold a word acting in catalogue texts, with category names only', async () => {
    const { deps } = setup();
    const result = await scanBlockedContent(deps, context, { source: 'thing' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.page?.scanned).toBe(3);
    expect(result.value.page?.hits).toEqual([
      {
        kind: 'thing',
        recordId: 'a1',
        sellerId: null,
        field: 'text',
        categories: [{ id: 'c1', name: 'Profanity' }],
      },
    ]);
    // A word whose catalogue action is off is not a hit; no text or word is in the answer.
    expect(JSON.stringify(result.value)).not.toMatch(/swear|quiet place/i);
  });

  it('refuses an unknown source and a bad cursor', async () => {
    const { deps } = setup();
    expect(await scanBlockedContent(deps, context, { source: 'nope' })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'source' }] },
    });
    expect(
      await scanBlockedContent(deps, context, { source: 'thing', after: "x'; --" }),
    ).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'after' }] },
    });
  });

  it('refuses a source kind that is badly named or registered twice', () => {
    const { deps } = setup();
    const again = deps.sources.get('thing')!;
    expect(() => deps.sources.register(again)).toThrow(/twice/);
    expect(() => deps.sources.register({ ...again, kind: 'Bad Kind' })).toThrow(
      /not a source kind/,
    );
  });
});

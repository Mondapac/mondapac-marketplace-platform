import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { BlockedWordsView } from '../../src/blocked-words/blocked-words-view.tsx';
import {
  languageOf,
  type BlockedWordCategory,
  type BlockedWordRow,
} from '../../src/blocked-words/types.ts';

// Screenshots of the Blocked words page with sample data (never committed output).

const cat = (
  id: string,
  code: string,
  en: string,
  fa: string,
  words: number,
  over: Partial<BlockedWordCategory> = {},
): BlockedWordCategory => ({
  id,
  code,
  names: { en, fa },
  actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'refuse' },
  archived: false,
  version: 1,
  words,
  ...over,
});
const categories: BlockedWordCategory[] = [
  cat('c1', 'profanity', 'Profanity', 'ناسزا', 9),
  cat('c2', 'sexual', 'Sexual', 'جنسی', 4),
  cat('c3', 'hate', 'Hate and discrimination', 'نفرت', 3),
  cat('c4', 'political', 'Political', 'سیاسی', 0, {
    actions: { catalogue: 'hold', reviews: 'hold', assistant: 'off' },
  }),
  cat('c5', 'cultural', 'Cultural and religious', 'فرهنگی و دینی', 0, {
    actions: { catalogue: 'hold', reviews: 'hold', assistant: 'off' },
  }),
  cat('c6', 'other', 'Other', 'سایر', 0),
];

const row = (id: string, word: string, over: Partial<BlockedWordRow>): BlockedWordRow => ({
  id,
  word,
  categoryId: 'c1',
  source: 'admin',
  note: null,
  addedAt: '2026-12-05T02:00:00Z',
  removedAt: null,
  ...over,
});
const rows: BlockedWordRow[] = [
  row('w1', 'bullshit', { source: 'base' }),
  row('w2', 'cunt', { source: 'base', categoryId: 'c2' }),
  row('w3', 'fucking', { source: 'base' }),
  row('w4', 'slur one', { source: 'base', categoryId: 'c3' }),
  row('w5', 'shitty', { note: 'Seen in reviews 3 Dec', addedAt: '2026-12-06T04:30:00Z' }),
  row('w6', 'wanker', { categoryId: 'c1', removedAt: '2026-12-06T07:00:00Z' }),
];

const q = new URLSearchParams(location.search);
const state = q.get('state') ?? 'list';
let scanCalls = 0;
const json = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
window.fetch = (input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
  if (url.includes('blocked-words/counts'))
    return json({
      counts: state === 'empty' ? { live: 0, removed: 0, all: 0 } : { live: 5, removed: 1, all: 6 },
    });
  if (url.includes('blocked-words/categories')) return json({ categories });
  if (url.includes('saved-filters')) return json({ filters: [] });
  if (url.includes('blocked-words/scan')) {
    // Scan existing content: the sources, then one page each (the body is not read here).
    scanCalls += 1;
    if (scanCalls === 1) {
      return json({
        sources: [
          { kind: 'store-name', label: 'Store names' },
          { kind: 'offer-description', label: 'Offer descriptions' },
          { kind: 'customer-name', label: 'Buyer names' },
        ],
        page: null,
      });
    }
    const hit = (kind: string, id: string, field: string, cats: string[]) => ({
      kind,
      recordId: id,
      sellerId: kind === 'customer-name' ? null : id,
      field,
      categories: cats.map((name) => ({ id: name, name })),
    });
    const pages: Record<number, unknown> = {
      2: {
        source: 'store-name',
        scanned: 412,
        hits: [hit('store-name', 's1', 'storeName', ['Profanity'])],
        next: null,
      },
      3: {
        source: 'offer-description',
        scanned: 3180,
        hits: [
          hit('offer-description', 'o1', 'description.en', ['Profanity', 'Sexual']),
          hit('offer-description', 'o2', 'description.fa', ['Hate and discrimination']),
        ],
        next: null,
      },
      4: {
        source: 'customer-name',
        scanned: 5240,
        hits: [hit('customer-name', 'b1', 'displayName', [])],
        next: null,
      },
    };
    return json({ sources: [], page: pages[scanCalls] ?? null });
  }
  if (url.includes('blocked-words/test')) {
    return json({
      outcome: { catalogue: 'refuse', reviews: 'hold', assistant: 'refuse' },
      hits: [{ id: 'w5', language: 'en', word: 'shitty', categoryId: 'c1' }],
    });
  }
  if (url.includes('blocked-words')) {
    return json({
      language: 'en',
      items: state === 'empty' ? [] : rows.filter((each) => each.removedAt === null),
      total: state === 'empty' ? 0 : 5,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      counts: {},
      live: state === 'empty' ? 0 : 5,
      limit: 500,
      languages: [{ code: 'en', englishName: 'English', live: 16 }],
    });
  }
  return json({});
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <PageHeader title="Blocked words" className="mb-4" />
      <BlockedWordsView
        languages={[
          languageOf('en', 'English'),
          languageOf('fa', 'Persian'),
          languageOf('ar', 'Arabic'),
        ]}
        initialLanguage="en"
        initialCategories={categories}
        permissionKeys={['settings.content.view', 'settings.content.manage']}
        csrfToken="tok"
        paging="pages"
        accountId="a1"
        marketId="AU"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);

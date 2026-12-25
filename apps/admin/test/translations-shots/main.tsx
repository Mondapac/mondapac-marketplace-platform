import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { TranslationsView } from '../../src/translations/translations-view.tsx';
import type { TranslationLanguage, TranslationRow } from '../../src/translations/types.ts';

// Screenshots of the Translations super list with sample data (never committed output).

const fa: TranslationLanguage = {
  code: 'fa',
  englishName: 'Persian',
  nativeName: 'فارسی',
  direction: 'rtl',
  state: 'draft',
  percent: 87,
};
const ar: TranslationLanguage = {
  code: 'ar',
  englishName: 'Arabic',
  nativeName: 'العربية',
  direction: 'rtl',
  state: 'published',
  percent: 12,
};

const row = (id: string, over: Partial<TranslationRow>): TranslationRow => ({
  id,
  keys: [{ key: id, version: 0 }],
  kind: 'site',
  areas: [id.split('.')[0] ?? id],
  english: '',
  status: 'missing',
  text: null,
  sensitive: false,
  uses: 1,
  updatedAt: null,
  mine: false,
  approvableByYou: false,
  newClaim: false,
  aiDraft: null,
  ...over,
});

const rows: TranslationRow[] = [
  row('checkout.payment.button', {
    english: 'Pay {amount}',
    status: 'reviewed',
    text: 'پرداخت {amount}',
    keys: [{ key: 'checkout.payment.button', version: 2 }],
    updatedAt: '2026-12-06T02:00:00Z',
  }),
  row('home.browse', {
    english: 'Browse products',
    areas: ['checkout', 'home'],
    keys: [
      { key: 'checkout.browse', version: 0 },
      { key: 'home.browse', version: 0 },
    ],
    uses: 12,
  }),
  row('product.badge.halal', {
    english: 'Certified halal',
    status: 'needs-approval',
    text: 'حلال تأییدشده',
    sensitive: true,
    approvableByYou: true,
    keys: [{ key: 'product.badge.halal', version: 1 }],
  }),
  row('cart.count', {
    english: '{count, plural, one {# item} other {# items}}',
    status: 'draft',
    text: '{count} کالا',
    uses: 2,
    keys: [{ key: 'cart.count', version: 1 }],
  }),
  row('account.orders.title', { english: 'Your orders', status: 'changed', text: 'سفارش‌های شما' }),
];

const q = new URLSearchParams(location.search);
const state = q.get('state') ?? 'list';
const json = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
window.fetch = (input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
  if (url.includes('translation-list/counts')) {
    return json({
      counts: {
        'to-translate': 171,
        'needs-approval': 9,
        'english-changed': 1,
        all: 1728,
        'my-edits': 4,
      },
    });
  }
  if (url.includes('translation-list/languages')) return json({ languages: [fa, ar] });
  if (url.includes('saved-filters')) return json({ filters: [] });
  if (url.includes('translation-list')) {
    return json({
      language: 'fa',
      items: state === 'empty' ? [] : rows,
      total: state === 'empty' ? 0 : rows.length,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      counts: {},
      areas: ['account', 'cart', 'checkout', 'home', 'product'],
    });
  }
  return json({});
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <PageHeader title="Translations" className="mb-4" />
      <TranslationsView
        languages={[fa, ar]}
        initialLanguage="fa"
        permissionKeys={['languages.translation.edit', 'languages.translation.approve']}
        csrfToken="tok"
        paging="pages"
        accountId="a1"
        marketId="AU"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);

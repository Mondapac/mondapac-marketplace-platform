import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { TranslationsView } from '../../src/translations/translations-view.tsx';
import type { UploadReport } from '../../src/translations/file/file-model.ts';
import { UploadTranslatorFile } from '../../src/translations/file/upload-file.tsx';
import type { TranslationLanguage, TranslationRow } from '../../src/translations/types.ts';

// Screenshots of the Translations super list with sample data (never committed output).

const fa: TranslationLanguage = {
  code: 'fa',
  englishName: 'Persian',
  nativeName: 'فارسی',
  direction: 'rtl',
  state: 'draft',
  percent: 87,
  humanReview: 412,
};
const ar: TranslationLanguage = {
  code: 'ar',
  englishName: 'Arabic',
  nativeName: 'العربية',
  direction: 'rtl',
  state: 'published',
  percent: 12,
  humanReview: 412,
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
  needsHumanReview: false,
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
    needsHumanReview: true,
    sensitive: true,
    approvableByYou: true,
    keys: [{ key: 'product.badge.halal', version: 1 }],
  }),
  row('checkout.agree-order', {
    english: 'By placing the order you agree to the terms.',
    status: 'reviewed',
    text: 'با ثبت سفارش، شرایط را می‌پذیرید.',
    needsHumanReview: true,
    keys: [{ key: 'checkout.agree-order', version: 2 }],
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
// The upload page: `file-ai` (AI drafts sent as a translator's work), `file-person` and `file-clean`.
const refusedRow = (rowNumber: number, key: string, code: string) => ({ rowNumber, key, code });
const reports: Readonly<Record<string, Partial<UploadReport>>> = {
  'file-ai': {
    aiDrafts: true,
    asDraft: true,
    rowsRead: 3167,
    drafts: 3166,
    doubtful: 90,
    needHumanReview: 412,
    refused: 1,
    refusedRows: [refusedRow(1886, 'checkout.kept-confirmed', 'unknown-key')],
  },
  'file-person': {
    withoutVersions: true,
    rowsRead: 480,
    reviewed: 402,
    needsApproval: 21,
    unchanged: 40,
    empty: 8,
    replaced: 12,
    confirmed: 3,
    newClaims: 2,
    refused: 9,
    refusedRows: Array.from({ length: 9 }, (_, index) =>
      refusedRow(14 + index * 7, `checkout.payment.line-${index}`, 'english-changed'),
    ),
  },
  'file-clean': { rowsRead: 40, reviewed: 40 },
};
const uploaded = (body: { readonly aiDrafts: boolean; readonly dryRun: boolean }) => {
  const over = reports[state] ?? {};
  if (over.aiDrafts === true && !body.aiDrafts) {
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'translations.columns-invalid',
          details: { columns: ['Persian'] },
        }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      ),
    );
  }
  return json({
    language: 'fa',
    asDraft: false,
    aiDrafts: false,
    withoutVersions: false,
    reviewed: 0,
    needsApproval: 0,
    drafts: 0,
    unchanged: 0,
    replaced: 0,
    confirmed: 0,
    newClaims: 0,
    kept: 0,
    doubtful: 0,
    needHumanReview: 0,
    empty: 0,
    refused: 0,
    refusedRows: [],
    ...over,
    dryRun: body.dryRun,
  });
};
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
  if (url.includes('translations/import')) {
    const sent = typeof init?.body === 'string' ? init.body : '{}';
    return uploaded(JSON.parse(sent) as Parameters<typeof uploaded>[0]);
  }
  if (url.includes('translation-list/counts')) {
    return json({
      counts: {
        'to-translate': 171,
        'needs-approval': 9,
        'english-changed': 1,
        'human-review': 412,
        all: 1728,
        'my-edits': 4,
      },
    });
  }
  if (url.includes('file-parts')) {
    return json({ maxRows: 5000, parts: [{ kind: 'site', area: 'checkout', texts: 5200 }] });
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
      {state.startsWith('file-') ? (
        <>
          <PageHeader title="Upload a translator file" className="mb-4" />
          <UploadTranslatorFile language={fa} csrfToken="tok" />
        </>
      ) : (
        <>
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
        </>
      )}
    </main>
  </NextIntlClientProvider>,
);

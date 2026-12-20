import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { DietReviewQueue } from '../../src/diet-review/queue.tsx';

// The Diet review page (diet and allergen DA3) with a stubbed API: the open list, the drawer with
// the facts, the reject dialog, the bulk approval, a decided row, the view-only drawer
// (`?viewonly=1`) and the empty view (`?state=empty`).
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const state = new URLSearchParams(location.search).get('state');

const row = (n: number, name: string, reasons: string[], over: object = {}) => ({
  id: id(400 + n),
  version: 1,
  status: 'open',
  reasons,
  productId: id(200 + n),
  productCode: `P0000${1000 + n}`,
  productName: name,
  scope: 'seller',
  sellerId: id(10),
  storeName: 'Rice & Co Pantry',
  openedAt: `2026-12-1${n}T01:00:00.000Z`,
  decidedAt: null,
  rejectReason: null,
  ...over,
});
const rows = [
  row(1, 'Brown rice crackers 150 g', ['legal-claim', 'high-risk-allergen']),
  row(2, 'Oat milk 1 L', ['legal-claim', 'energy-mismatch']),
  row(3, 'Vegan date bars 6 pack', ['animal-free-claim'], {
    scope: 'platform',
    sellerId: null,
    storeName: null,
  }),
  row(4, 'Tahini 450 g', ['sample'], { storeName: 'Corner Pantry', sellerId: id(11) }),
  row(5, 'Lentil chips 100 g', ['high-risk-allergen'], {
    status: 'rejected',
    decidedAt: '2026-12-18T05:00:00.000Z',
    rejectReason: 'differs-from-label',
  }),
];
const facts = {
  diet: ['gluten-free', 'vegetarian'],
  contains: ['soy', 'sesame'],
  mayContain: ['peanut'],
  statementComplete: true,
  basis: 'per-100g',
  nutrition: {
    energy: 1650,
    protein: 8.2,
    fatTotal: 3.1,
    fatSaturated: 0.6,
    carbohydrate: 78.4,
    sugars: 1.2,
    sodium: 320,
  },
  ingredients: 'Brown rice (92%), sesame seeds, soy sauce (water, soybeans, salt), sea salt.',
  energyMismatch: true,
};

window.fetch = ((input: string) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  const query = new URLSearchParams(input.split('?')[1] ?? '');
  let body: unknown = { code: 'not-found' };
  let status = 200;
  if (path === 'lists/admin/saved-filters') {
    body = { items: [], canShare: true };
  } else if (path === 'catalog/admin/diet-reviews') {
    const wanted = query.get('status') ?? 'open';
    const shown =
      state === 'empty' ? [] : wanted === 'all' ? rows : rows.filter((r) => r.status === wanted);
    body = {
      items: shown,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      total: shown.length,
      totalOpen: state === 'empty' ? 0 : 4,
      searchCapped: false,
      sellers: [
        { sellerId: id(10), storeName: 'Rice & Co Pantry' },
        { sellerId: id(11), storeName: 'Corner Pantry' },
      ],
      sellersCapped: false,
    };
  } else if (path === 'catalog/admin/diet-reviews/bulk-approve') {
    body = {
      counts: { done: 1, skipped: 1, failed: 0 },
      results: [
        { id: id(401), outcome: 'done', name: 'Brown rice crackers 150 g' },
        {
          id: id(402),
          outcome: 'skipped',
          reason: 'diet-review.own-submission',
          name: 'Oat milk 1 L',
        },
      ],
    };
  } else if (path.startsWith('catalog/admin/diet-reviews/')) {
    const found = rows.find((r) => r.id === path.split('/').pop());
    if (found === undefined) status = 404;
    else body = { ...found, facts, note: null };
  }
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <PageHeader title="Diet reviews" className="mb-4" />
      <DietReviewQueue
        paging="pages"
        accountId={id(99)}
        marketId="AU"
        csrfToken="tok"
        zone="Australia/Brisbane"
        canApprove={new URLSearchParams(location.search).get('viewonly') === null}
        names={{
          allergens: { soy: 'Soy', sesame: 'Sesame', peanut: 'Peanut' },
          diets: { 'gluten-free': 'Gluten free', vegetarian: 'Vegetarian' },
        }}
      />
    </main>
  </NextIntlClientProvider>,
);

import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { SellersPage } from '../../src/sellers/sellers-page.tsx';
import { NO_SELLER_FILTERS, type SellersState } from '../../src/sellers/sellers-state.ts';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import type { SellerListing, SellerResults } from '../../src/storefront/types.ts';

// The All stores page with made-up directory answers, for screenshots. `?s=many | one | none |
// member | search | nofound | follow | guest`,
// `&dir=rtl`, `&open=1` opens the All filters drawer.
const q = new URLSearchParams(location.search);
const s = q.get('s') ?? 'many';
document.documentElement.dir = q.get('dir') === 'rtl' ? 'rtl' : 'ltr';

const NAMES = [
  'AFG hypermarket',
  'Kedron Halal Butchers',
  'Sunnybank Meats',
  'Annerley Pantry',
  'Carindale Bakery',
  'Wynnum Fresh',
  'Mt Gravatt Spices',
  'Indooroopilly Dairy',
  'Logan Grocers',
  'Chermside Sweets',
  'Zillmere Poultry',
  'Toowong Organics',
  'Stones Corner Deli',
  'Coorparoo Seafood',
];
const store = (i: number): SellerListing => ({
  id: `store-${i}`,
  name: NAMES[i % NAMES.length]!,
  city: 'Greater Brisbane',
  sellingSince: 2024 + (i % 3),
  certifications: i % 2 === 0 ? [{ type: 'halal', name: 'Halal' }] : [],
  categories: [{ code: 'grocery', name: i % 3 === 0 ? 'Butcher' : 'Grocery' }],
  sameDay: i % 3 === 0,
  delivery: i % 3 === 0 ? ['pickup', 'same-day'] : ['pickup', 'scheduled'],
  ...(i % 4 === 0 ? {} : { ratings: { satisfaction: 90 + (i % 9), count: 10 + i } }),
  newStore: i % 5 === 0,
  ...(i % 2 === 0 ? {} : { minimumOrder: { amount: 2000 + i * 100, currency: 'AUD' } }),
  ...(i % 3 === 1 ? { freeDeliveryOver: { amount: i === 1 ? 0 : 6000, currency: 'AUD' } } : {}),
  productCount: 40 + i * 17,
  thumbnails: [],
});
const facets = (n: number): SellerResults['facets'] => ({
  newSellers: s === 'one' ? 0 : 3,
  sameDay: s === 'one' ? 0 : 5,
  certifications: [{ id: 'halal', name: 'Halal', count: n }],
  categories: [
    { id: 'butcher', name: 'Butcher', count: s === 'one' ? 0 : 5 },
    { id: 'grocery', name: 'Grocery', count: n },
    { id: 'bakery', name: 'Bakery', count: 0 },
  ],
  minimums: [
    { id: 'none', count: s === 'one' ? 0 : 7, bucket: { id: 'none' } },
    { id: 'le-3000', count: n, bucket: { id: 'le-3000', max: { amount: 3000, currency: 'AUD' } } },
  ],
  delivery: [
    { id: 'pickup', count: n },
    { id: 'instant', count: 0 },
    { id: 'same-day', count: s === 'one' ? 0 : 5 },
    { id: 'scheduled', count: s === 'one' ? 0 : 9 },
  ],
  topRated: s === 'one' ? 0 : 8,
  freeDelivery: s === 'one' ? 0 : 6,
  offers: s === 'one' ? 0 : 4,
  ...(s === 'member' || s === 'follow' ? { following: 3 } : {}),
  distances: [],
});
const sorts: SellerResults['sorts'] = [
  'recommended',
  'popular',
  'top-rated',
  'lowest-minimum',
  'newest',
  'name',
];
const START: SellersState = { filters: NO_SELLER_FILTERS, sort: 'recommended', page: 1 };
const some = (n: number, extra: Partial<SellerResults> = {}): SellerResults => ({
  items: Array.from({ length: n }, (_, i) => store(i)),
  total: n,
  all: 14,
  location: 'unknown',
  facets: facets(n),
  sorts,
  ...extra,
});
const phase4: Record<string, [SellerResults, SellersState]> = {
  member: [{ ...some(12, { personal: true }), total: 14 }, START],
  search: [some(1), { ...START, search: 'afg hyper' }],
  nofound: [some(0), { ...START, search: 'zanzibar' }],
  follow: [
    some(3, { personal: true }),
    { ...START, filters: { ...NO_SELLER_FILTERS, following: true } },
  ],
  guest: [
    some(0, { signInToFollow: true }),
    { ...START, filters: { ...NO_SELLER_FILTERS, following: true } },
  ],
};
const results: SellerResults =
  phase4[s]?.[0] ??
  (s === 'one'
    ? { items: [store(0)], total: 1, all: 1, location: 'unknown', facets: facets(1), sorts }
    : s === 'none'
      ? { items: [], total: 0, all: 14, location: 'unknown', facets: facets(14), sorts }
      : {
          items: Array.from({ length: 12 }, (_, i) => store(i)),
          total: 14,
          all: 14,
          location: 'unknown',
          facets: facets(14),
          sorts,
        });
const state: SellersState =
  phase4[s]?.[1] ??
  (s === 'none'
    ? {
        filters: {
          ...NO_SELLER_FILTERS,
          categories: ['bakery'],
          topRated: true,
          freeDelivery: true,
          offers: true,
        },
        sort: 'name',
        page: 1,
      }
    : START);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider>
      {/* Stands in for the site header: the phone's sticky filter bar stops right under it. */}
      <div style={{ height: 'var(--sf-header-height)', background: 'var(--sf-line)' }} />
      <main className="main">
        <SellersPage results={results} state={state} ratingsShown />
      </main>
    </StoreProvider>
  </NextIntlClientProvider>,
);

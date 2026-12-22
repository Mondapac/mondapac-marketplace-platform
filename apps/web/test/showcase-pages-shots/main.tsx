import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ShowcaseSection } from '../../src/home/showcase-section.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import type { ShowcaseCard, ShowcaseView } from '../../src/storefront/types.ts';

// Showcases on the other pages (showcases phase 4), for screenshots, with made-up data and the
// page's own parts drawn as plain blocks. `?s=category | seller | cart`, `&dir=rtl`.
const q = new URLSearchParams(location.search);
const s = q.get('s') ?? 'category';
document.documentElement.dir = q.get('dir') === 'rtl' ? 'rtl' : 'ltr';
const names = [
  'Lamb leg 1 kg',
  'Chicken thigh 1 kg',
  'Beef mince 500 g',
  'Goat shoulder 1 kg',
  'Beef sausages',
  'Lamb chops 500 g',
  'Chicken breast 1 kg',
];
const card = (n: number): ShowcaseCard => ({
  id: `p${n}`,
  name: names[n % names.length]!,
  sellerName: 'Green Acre',
  category: 'meat',
  certifications: [],
  price: { amount: 1890 + n * 130, currency: 'AUD' },
});
const view = (title: string, n: number): ShowcaseView => ({
  id: title,
  content: 'product',
  tiles: [],
  layout: 'carousel',
  title,
  href: '/offers',
  rows: 1,
  colour: { preset: 'plain' },
  compact: false,
  devices: 'all',
  card: { discountBadge: true, timeLeft: true, rating: true, addToCart: true },
  items: Array.from({ length: n }, (_, i) => card(i)),
});
const block = (label: string, height: number) => (
  <div
    style={{
      border: '1px dashed #aaa',
      borderRadius: 8,
      padding: 12,
      margin: '12px 0',
      minHeight: height,
      color: '#666',
    }}
  >
    {label}
  </div>
);
const pageOf =
  s === 'seller' ? (
    <>
      {block('Seller header (name, rating, address)', 90)}
      <ShowcaseSection view={view('More from this store', 6)} />
      {block('Products | About | Certificates tabs and the product grid', 220)}
    </>
  ) : s === 'cart' ? (
    <>
      {block('Cart items, totals and Checkout button', 260)}
      <ShowcaseSection view={view('You may also like', 6)} />
    </>
  ) : (
    <>
      {block('Category title, chips and filters', 120)}
      <ShowcaseSection view={view('Best sellers in this category', 6)} />
      {block('Product grid (the list)', 260)}
      <ShowcaseSection view={view('Special prices', 6)} />
    </>
  );
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <StoreProvider
      cartSource={SAMPLE_CART_SOURCE}
      initialLiveCart={null}
      photoBase={null}
      departments={{}}
      initialDeliverTo={null}
      deliverGuess={null}
      live={false}
    >
      <div className="page">{pageOf}</div>
    </StoreProvider>
  </NextIntlClientProvider>,
);

import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ShowcaseSection } from '../../src/home/showcase-section.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import type { ShowcaseCard, ShowcaseView } from '../../src/storefront/types.ts';

// Personal showcases (showcases phase 5) as a consenting buyer sees them once filled, with made-up
// data and the page's other parts drawn as plain blocks. `?s=home | product`, `&dir=rtl`. A buyer
// without consent or views sees the page without these sections (nothing holds their place).
const q = new URLSearchParams(location.search);
const s = q.get('s') ?? 'home';
document.documentElement.dir = q.get('dir') === 'rtl' ? 'rtl' : 'ltr';
const names = [
  'Lamb leg 1 kg',
  'Basmati rice 5 kg',
  'Medjool dates 500 g',
  'Chicken thigh 1 kg',
  'Lentils 1 kg',
  'Pistachios 250 g',
  'Olive oil 1 L',
];
const card = (n: number): ShowcaseCard => ({
  id: `p${n}`,
  name: names[n % names.length]!,
  sellerName: 'Green Acre',
  category: 'pantry',
  certifications: [],
  price: { amount: 690 + n * 210, currency: 'AUD' },
});
const view = (
  titleKey: 'for-you' | 'recently-viewed',
  layout: 'carousel' | 'grid',
  n: number,
): ShowcaseView => ({
  id: titleKey,
  content: 'product',
  layout,
  title: titleKey === 'for-you' ? 'Picked for you' : 'Recently viewed',
  titleKey,
  rows: 1,
  colour: { preset: titleKey === 'for-you' ? 'soft' : 'plain' },
  compact: false,
  devices: 'all',
  card: { discountBadge: true, timeLeft: true, rating: true, addToCart: true },
  items: Array.from({ length: n }, (_, i) => card(i)),
  tiles: [],
  personal: true,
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
  s === 'product' ? (
    <>
      {block('Product photos, price, Add to cart', 220)}
      <ShowcaseSection view={view('recently-viewed', 'carousel', 6)} />
    </>
  ) : (
    <>
      {block('Slider and category strip', 140)}
      <ShowcaseSection view={view('recently-viewed', 'carousel', 6)} />
      <ShowcaseSection view={view('for-you', 'grid', 6)} />
      {block('Other showcases of the home page', 120)}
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

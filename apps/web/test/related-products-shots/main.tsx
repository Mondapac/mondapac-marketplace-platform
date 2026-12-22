import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ShowcaseSection } from '../../src/home/showcase-section.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import { relatedRows } from '../../src/storefront/related-rows.ts';
import type { ShowcaseCard, ShowcaseView } from '../../src/storefront/types.ts';

// Showcases on the other pages (showcases phase 4), for screenshots, with made-up data and the
// page's own parts drawn as plain blocks. `?s=category | seller | cart`, `&dir=rtl`.
const q = new URLSearchParams(location.search);
const s = q.get('s') ?? 'normal';
document.documentElement.dir = q.get('dir') === 'rtl' ? 'rtl' : 'ltr';
// The built CSS keys RTL icon flips on the page language, as the real pages' lang attribute does.
document.documentElement.lang = q.get('dir') === 'rtl' ? 'fa' : 'en';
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
const related = (
  title: string,
  kind: string,
  titleKey: ShowcaseView['titleKey'],
  n = 6,
): ShowcaseView => ({
  ...view(title, n),
  sourceKind: kind,
  ...(titleKey === undefined ? {} : { titleKey }),
});
const soldOut = s === 'soldout';
const withSwitch = (v: ShowcaseView): ShowcaseView =>
  v.sourceKind === 'bought-together' ? { ...v, hideWhenSoldOut: true } : v;
// What the route does: one read answers both slots, then the product's own state decides the rows.
const rows = relatedRows(
  {
    'after-details': soldOut
      ? [withSwitch(related('x', 'bought-together', 'bought-together'))]
      : [related('x', 'similar', 'similar')],
    below: [
      ...(soldOut
        ? [related('x', 'similar', 'similar')]
        : [related('x', 'bought-together', 'bought-together')]),
      related('x', 'same-seller', 'same-seller'),
      related('x', 'same-brand', 'same-brand'),
    ].map((v, i) => ({
      ...v,
      id: `below-${i}`,
      hideWhenSoldOut: v.sourceKind === 'bought-together' ? (true as const) : undefined,
    })),
  },
  soldOut,
);
const pageOf = (
  <>
    {block(
      soldOut
        ? 'Product details (out of stock), Other sellers: none in stock'
        : 'Product details, specifications, Other sellers',
      220,
    )}
    <a className="rel-skip" href="#reviews">
      Skip to reviews
    </a>
    {(rows['after-details'] ?? []).map((v) => (
      <ShowcaseSection key={v.id} view={v} />
    ))}
    <div id="reviews">{block('Reviews', 160)}</div>
    {(rows.below ?? []).map((v) => (
      <ShowcaseSection key={v.id} view={v} />
    ))}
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

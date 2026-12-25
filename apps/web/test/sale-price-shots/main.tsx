import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { CartPage } from '../../src/cart/cart-page.tsx';
import { liveCartOf } from '../../src/cart/live-cart.ts';
import { ProductCard } from '../../src/home/product-card.tsx';
import { ProductPage } from '../../src/product/product-page.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { productDetailOf, type ProductDetailBody } from '../../src/storefront/product-detail.ts';
import { searchCardsOf } from '../../src/storefront/home-source.ts';

// Marketing PR 2.5 for review: ?v=cards (a search answer), product (the product page) and cart (a
// guest's cart), PR 2.3: gift-spend-more, gift-earned, gift-given (a signed-in buyer), PR 2.4: near-expiry, each from a body as the API sends it; ?dir=rtl turns the page. Mock data only.
const query = new URLSearchParams(location.search);
const view = query.get('v') ?? 'cards';
const rtl = query.get('dir') === 'rtl';
document.documentElement.dir = rtl ? 'rtl' : 'ltr';
const locale = rtl ? 'fa' : 'en';

const id = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const aud = (amount: string) => ({ amount, currency: 'AUD' });
const stock = { status: 'in-stock' as const, onlyLeft: null };
const halal = {
  typeCode: 'halal',
  typeName: 'Halal certified',
  artworkKey: 'halal',
  basis: 'SELLER',
  sellerClaim: false,
};

// PR 2.4: the date on the pack of a near-expiry sale.
const packDate = { kind: 'USE_BY', date: '2026-12-31' };

const result = (n: number, name: string, sellerName: string, rest: object) => ({
  offerId: id(0x100 + n),
  productId: id(0x200 + n),
  sellerId: id(0x300 + n),
  name,
  shortText: null,
  categoryIds: [id(0x400)],
  primaryImage: null,
  sellerName,
  badges: [halal],
  onlyLeft: null,
  cartVariantId: id(0x500 + n),
  sale: null,
  ...rest,
});
const cards = searchCardsOf(
  [
    result(1, 'Lamb mince 500 g', 'Halal Corner', {
      price: { from: aud('1250'), varies: false },
      sale: { from: aud('1000'), varies: false, was: aud('1250'), endsAt: null, packDate },
    }),
    result(2, 'Basmati rice', 'Tehran Grocer', {
      price: { from: aud('890'), varies: true },
      cartVariantId: null,
      sale: { from: aud('712'), varies: true, was: aud('890'), endsAt: null },
    }),
    result(3, 'Saffron 1 g', 'Saffron House', {
      price: { from: aud('1490'), varies: false },
      sale: { from: aud('1192'), varies: false, was: null, endsAt: null },
    }),
    result(4, 'Turkish delight 250 g', 'Sweet Bazaar', {
      price: { from: aud('950'), varies: false },
    }),
  ],
  new Map([[id(0x400), 'meat']]),
);

const offer = (n: number, storeName: string, price: string, sale: object) => ({
  offerId: id(0x100 + n),
  sellerId: id(0x300 + n),
  seller: { storeName, minimumOrder: null },
  badges: [halal],
  units: [
    {
      variantId: id(0x500),
      label: null,
      price: aud(price),
      taxInclusive: true,
      special: null,
      sale: null,
      regularPrice: null,
      stock,
      ...sale,
    },
  ],
});
const detail: ProductDetailBody = {
  productId: id(0x201),
  name: 'Lamb mince 500 g',
  shortDescription: 'Fresh lamb mince from Queensland.',
  description: 'Minced daily and packed cold.',
  categoryIds: [id(0x400)],
  offers: [
    offer(1, 'Halal Corner', '1250', {
      sale: { price: aud('1000'), packDate },
      regularPrice: aud('1250'),
    }),
    offer(2, 'Kedron Butchers', '1300', {
      sale: { price: aud('1105'), packDate: { kind: 'BEST_BEFORE', date: '2027-01-15' } },
      regularPrice: aud('1300'),
    }),
    offer(3, 'Logan Road Meats', '1190', {}),
  ],
};

const giftLine = {
  lineId: id(0x602),
  offerId: id(0x109),
  variantId: id(0x509),
  quantity: 1,
  state: 'buyable',
  reason: null,
  unitPrice: aud('990'),
  previousPrice: null,
  availability: stock,
  display: {
    productId: id(0x209),
    productName: 'Medjool dates 500 g',
    variantLabel: null,
    imageId: null,
    categoryId: id(0x400),
  },
};
const cart = liveCartOf(
  {
    groups: [
      {
        sellerId: id(0x301),
        sellerName: 'Halal Corner',
        minimumOrder: { state: 'none', minimum: null },
        lines: [
          {
            lineId: id(0x601),
            offerId: id(0x101),
            variantId: id(0x501),
            quantity: 2,
            state: 'buyable',
            reason: null,
            unitPrice: aud('1250'),
            previousPrice: null,
            availability: stock,
            display: {
              productId: id(0x201),
              productName: 'Lamb mince 500 g',
              variantLabel: null,
              imageId: null,
              categoryId: id(0x400),
            },
          },
          ...(view === 'gift-given' ? [giftLine] : []),
        ],
      },
    ],
    lineCount: view === 'gift-given' ? 2 : 1,
    includedTax: aud('227'),
    discount: aud('500'),
  },
  null,
  { [id(0x400)]: 'meat' },
);

const giftState = view.startsWith('gift-') ? view.slice('gift-'.length) : null;
const given = giftState === 'given';
const signedInView = giftState !== null || view === 'near-expiry';
const summary = {
  items: aud(given ? '3490' : '2500'),
  itemDiscount: aud(given ? '990' : '0'),
  delivery: aud('0'),
  deliveryDiscount: aud('0'),
  tax: aud('227'),
  total: aud('2500'),
  lines:
    view === 'near-expiry'
      ? [{ offerId: id(0x101), variantId: id(0x501), packDate: { ...packDate, units: 1 } }]
      : [],
  discounts: given ? [{ kind: 'gift', sellerId: id(0x301), amount: aud('990') }] : [],
  gifts: (giftState === null ? [] : [giftState]).map((state) => ({
    sellerId: id(0x301),
    productId: id(0x209),
    productName: 'Medjool dates 500 g',
    state,
    units: 1,
    remaining: giftState === 'spend-more' ? aud('1500') : null,
    maxPrice: aud('1000'),
    selectedGoods: false,
  })),
};
const signedIn: Record<string, unknown> = {
  'identity/customer/session': { email: 'jo@example.com', displayName: 'Jo', csrfToken: 't' },
  'customers/me/addresses': { addresses: [], limit: 10 },
};
globalThis.fetch = (input) => {
  const path = new URL(
    input instanceof Request ? input.url : input,
    location.href,
  ).pathname.replace(/^\/api\//, '');
  const body = !signedInView
    ? undefined
    : (signedIn[path] ?? (path.includes('summary') ? summary : undefined));
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status: body === undefined ? 401 : 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
};
sessionStorage.clear();

const page = () => {
  if (view === 'cart' || signedInView) return <CartPage />;
  if (view === 'product')
    return (
      <ProductPage
        product={productDetailOf(detail, locale, {
          minimum: (amount) => `Minimum order ${amount}`,
          noMinimum: 'No minimum order',
        })!}
        category={undefined}
      />
    );
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
      {cards.map((card) => (
        <ProductCard key={card.id} product={card} />
      ))}
    </div>
  );
};
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
    <StoreProvider live initialLiveCart={view === 'cart' || signedInView ? cart : null}>
      <main style={{ maxWidth: 1180, margin: '0 auto', padding: 16 }}>{page()}</main>
    </StoreProvider>
  </NextIntlClientProvider>,
);

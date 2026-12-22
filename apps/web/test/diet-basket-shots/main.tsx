import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BasketProposalCardView } from '../../src/assistant/cart-card-views.tsx';
import { basketProposalOf } from '../../src/assistant/cart-cards.ts';
import { StoreProvider } from '../../src/shell/store-context.tsx';

// Assistant stage 5 (S5-F) screenshots, not part of CI: a planned list with its diet and allergy
// filter, made-up data. `?p=used | none | guest`, `&dir=rtl`.
const q = new URLSearchParams(location.search);
document.documentElement.dir = q.get('dir') === 'rtl' ? 'rtl' : 'ltr';
const profile = q.get('p') ?? 'used';
const U = (n: number) => `0192f000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const aud = (amount: string) => ({ amount, currency: 'AUD' });
const option = (n: number, name: string, cents: string) => ({
  offerId: U(n),
  productId: U(n + 50),
  sellerId: U(3),
  sellerName: 'Green Acre',
  name,
  variantId: U(n + 80),
  price: aud(cents),
  priceFrom: false,
  taxInclusive: true,
  quantity: 1,
  sizeNote: 'exact',
  maxQuantity: 6,
});
const card = basketProposalOf({
  kind: 'basket-proposal',
  diet: {
    allergens:
      profile === 'used'
        ? [
            { code: 'peanut', level: 'allergy', source: 'profile' },
            { code: 'milk', level: 'preference', source: 'profile' },
          ]
        : [{ code: 'peanut', level: 'allergy', source: 'conversation' }],
    diets: [{ code: 'gluten-free', source: profile === 'used' ? 'profile' : 'conversation' }],
    relaxed: profile === 'used' ? ['sesame'] : [],
    excludedNotRecorded: 4,
    excludedNotMatching: 2,
    filteredLines: [0, 1],
    profile,
    checkLabel: true,
  },
  proposal: {
    mode: 'multi-store',
    goal: 'best-match',
    itemCount: 3,
    stores: [
      {
        sellerId: U(3),
        sellerName: 'Green Acre',
        lines: [
          {
            ...option(1, 'Gluten free sourdough 500 g', '690'),
            itemIndex: 0,
            text: 'bread',
            lineTotal: aud('690'),
            alternatives: [],
          },
          {
            ...option(2, 'Brown rice pasta 500 g', '420'),
            itemIndex: 1,
            text: 'pasta',
            lineTotal: aud('420'),
            alternatives: [],
          },
        ],
        subtotal: aud('1110'),
        subtotalIsFrom: false,
      },
    ],
    uncertain: [],
    notFound: [{ itemIndex: 2, text: 'muesli bars', reason: 'not-found' }],
    alternativeStores: [],
    total: aud('1110'),
    totalIsFrom: false,
    deliveryShownAtCheckout: true,
  },
})!;
const names = {
  allergens: { peanut: 'Peanut', milk: 'Milk', sesame: 'Sesame' },
  diets: { 'gluten-free': 'Gluten free' },
  groups: {},
};
window.fetch = (input: string | URL | Request) =>
  Promise.resolve(
    (input instanceof Request ? input.url : input.toString()).includes('food-names')
      ? new Response(JSON.stringify(names), { headers: { 'content-type': 'application/json' } })
      : new Response('{}', { status: 404 }),
  );
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider live={true} initialLiveCart={null}>
      <main className="asw" style={{ maxInlineSize: 420, margin: '16px auto', padding: '0 12px' }}>
        <BasketProposalCardView card={card} onAsk={() => undefined} onSignIn={() => undefined} />
      </main>
    </StoreProvider>
  </NextIntlClientProvider>,
);

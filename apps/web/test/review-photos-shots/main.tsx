import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { ProductReviews } from '../../src/reviews/product-reviews.tsx';
import { ReviewForm } from '../../src/reviews/review-form.tsx';
import { ownReviewOf, productSummaryOf, reviewsPageOf } from '../../src/reviews/reviews-model.ts';
import '../../src/reviews/reviews.css';
import { StoreProvider } from '../../src/shell/store-context.tsx';

// Reviews v2 phase 6 for review: the product page with photos (?v=page), the review form with
// the photo part (?v=form) and an edit with the buyer's own photos (?v=edit). Mock data only.
const view = new URLSearchParams(location.search).get('v') ?? 'page';
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const OFFER = '0190a000-0000-7000-8000-0000000000a2';
const PRODUCT = '0190a000-0000-7000-8000-0000000000a3';
const photo = (n: number) => ({
  id: `0190a000-0000-7000-8000-0000000002${String(n).padStart(2, '0')}`,
  width: n % 2 === 0 ? 960 : 1280,
  height: n % 2 === 0 ? 1280 : 960,
});
const review = (n: number, extra: object) => ({
  id: `0190a000-0000-7000-8000-00000000010${n}`,
  rating: 5,
  title: null,
  body: null,
  locale: 'en',
  author: { kind: 'verified-buyer' },
  boughtFrom: { offerId: OFFER, sellerId: SELLER },
  publishedOn: '2026-12-01',
  editedOn: null,
  helpfulCount: 0,
  reply: null,
  tags: [],
  ...extra,
});
const summary = productSummaryOf({
  count: 12,
  averageTimes100: 458,
  histogram: [0, 1, 1, 2, 8],
  shown: true,
  reportReasons: [],
  tagCounts: [],
  photos: {
    uploads: 3,
    reviewsWithPhotos: 4,
    strip: [1, 2, 3, 4, 5, 6, 7].map((n) => ({
      ...photo(n),
      reviewId: '0190a000-0000-7000-8000-000000000101',
    })),
  },
})!;
const page = reviewsPageOf({
  reviews: [
    review(1, {
      author: { kind: 'named', name: 'Sara K.' },
      title: 'Lovely fresh lamb',
      body: 'Tender and well trimmed. Came cold in an insulated bag.',
      helpfulCount: 3,
      photos: [photo(1), photo(2), photo(3)],
    }),
    review(2, { rating: 4, body: 'Good value for the weekly shop.' }),
  ],
  nextCursor: null,
})!;
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const json = (status: number, body: object) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  if (url.includes('identity/customer/session')) {
    return json(200, {
      accountId: 'a1',
      email: 'ali@example.com',
      displayName: 'Ali',
      csrfToken: 't',
    });
  }
  return json(404, {});
};
const BUYER = { firstName: 'Ali', fullName: 'Ali R.', email: 'ali@example.com', addresses: [] };
const existing = ownReviewOf({
  id: '0190a000-0000-7000-8000-000000000101',
  productId: PRODUCT,
  offerId: OFFER,
  sellerId: SELLER,
  rating: 5,
  title: 'Lovely fresh lamb',
  body: 'Tender and well trimmed.',
  anonymous: false,
  status: 'held',
  editableUntil: '2099-01-01T00:00:00.000Z',
  photos: [photo(1), photo(2)],
})!;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider initialCustomer={BUYER}>
      <main style={{ maxWidth: 960, margin: '0 auto', padding: 16 }}>
        {view === 'form' || view === 'edit' ? (
          <ReviewForm
            productId={PRODUCT}
            productName="Lamb mince 500 g"
            existing={view === 'edit' ? existing : undefined}
            photosMax={3}
            onSaved={() => undefined}
            onCancel={() => undefined}
          />
        ) : (
          <ProductReviews
            productId={PRODUCT}
            summary={summary}
            initial={page}
            sellers={{ [SELLER]: 'Tehran Grocer' }}
            photoBase={{ origin: location.origin, marketId: 'AU' }}
          />
        )}
      </main>
    </StoreProvider>
  </NextIntlClientProvider>,
);

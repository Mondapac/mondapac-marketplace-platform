import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { ProductReviews } from '../../src/reviews/product-reviews.tsx';
import { ReviewForm } from '../../src/reviews/review-form.tsx';
import { productSummaryOf, reviewsPageOf } from '../../src/reviews/reviews-model.ts';
import '../../src/reviews/reviews.css';
import { StoreProvider } from '../../src/shell/store-context.tsx';

// Reviews v2 phase 3 for review: the product page with quick tag counts and a Report form
// (?v=page), and the review form with quick tags (?v=form). Mock data only.
const view = new URLSearchParams(location.search).get('v') ?? 'page';
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const OFFER = '0190a000-0000-7000-8000-0000000000a2';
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
  reportReasons: ['personal-information', 'abusive', 'irrelevant', 'fake'],
  tagCounts: [
    { tag: 'fresh', count: 9 },
    { tag: 'well-packed', count: 6 },
    { tag: 'arrived-cold', count: 5 },
    { tag: 'would-buy-again', count: 4 },
    { tag: 'damaged', count: 1 },
  ],
})!;
const page = reviewsPageOf({
  reviews: [
    review(1, {
      author: { kind: 'named', name: 'Sara K.' },
      title: 'Lovely fresh lamb',
      body: 'Tender and well trimmed. Came cold in an insulated bag.',
      helpfulCount: 3,
      tags: ['fresh', 'arrived-cold', 'would-buy-again'],
    }),
    review(2, {
      rating: 4,
      body: 'Good value for the weekly shop.',
      tags: ['good-value', 'well-packed'],
    }),
  ],
  nextCursor: null,
})!;
// The browser calls: the session (for the CSRF token) and the report, which answers "own review"
// in the ?v=page-error scenario.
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
  if (url.includes('/report')) {
    return view === 'page-error'
      ? json(409, { statusCode: 409, code: 'reviews.own-review' })
      : json(200, { reported: true });
  }
  return json(404, {});
};
const BUYER = { firstName: 'Ali', fullName: 'Ali R.', email: 'ali@example.com', addresses: [] };

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider initialCustomer={BUYER}>
      <main style={{ maxWidth: 960, margin: '0 auto', padding: 16 }}>
        {view === 'form' ? (
          <ReviewForm
            productId="0190a000-0000-7000-8000-0000000000a3"
            productName="Lamb mince 500 g"
            quickTags={{
              offered: [
                'fresh',
                'well-packed',
                'arrived-cold',
                'good-value',
                'would-buy-again',
                'short-dated',
                'damaged',
                'not-fresh',
              ],
              max: 3,
            }}
            onSaved={() => undefined}
            onCancel={() => undefined}
          />
        ) : (
          <ProductReviews
            productId="0190a000-0000-7000-8000-0000000000a3"
            summary={summary}
            initial={page}
            sellers={{ [SELLER]: 'Tehran Grocer' }}
          />
        )}
      </main>
    </StoreProvider>
  </NextIntlClientProvider>,
);

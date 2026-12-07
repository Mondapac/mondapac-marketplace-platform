import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ReviewsList } from '../../src/reviews/reviews-list.tsx';
import { SavedRepliesButton } from '../../src/reviews/saved-replies.tsx';
import { ReviewsStats } from '../../src/reviews/stats.tsx';
import type {
  ReplyTemplatesAnswer,
  ReviewListPage,
  ReviewStats,
  SellerReviewRow,
} from '../../src/reviews/types.ts';

// A stand-in for the seller's Reviews page (reviews v2 phase 7): the page header with Saved
// replies, the statistics strip and the list, against a mocked `/api/`.

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'full';
const row = (n: number, rating: number, body: string, replied = false): SellerReviewRow => ({
  id: `0190a000-0000-7000-8000-00000000010${n}`,
  productId: '0190a000-0000-7000-8000-0000000000b1',
  offerId: '0190a000-0000-7000-8000-0000000000c1',
  orderRef: '0190a000-0000-7000-8000-0000000000d1',
  rating,
  title: rating >= 4 ? 'Fresh and well packed' : 'Arrived cold',
  body,
  locale: 'en',
  publishedAt: `2026-12-0${n}T10:00:00.000Z`,
  reply: replied
    ? {
        body: 'Thank you for your review!',
        createdAt: `2026-12-0${n}T12:00:00.000Z`,
        editedAt: null,
        editableUntil: '2026-12-20T12:00:00.000Z',
      }
    : null,
  actions: replied ? ['open', 'edit-reply', 'report'] : ['open', 'reply', 'report'],
});
const rows = [
  row(5, 5, 'Lovely olive oil, will buy again.'),
  row(4, 2, 'The box was warm when it arrived and the dates were short.'),
  row(3, 4, 'Good value and quick delivery.', true),
];
const page: ReviewListPage = {
  items: scenario === 'empty' ? [] : rows,
  counts:
    scenario === 'empty'
      ? { all: 0, unanswered: 0, answered: 0, low: 0 }
      : { all: 31, unanswered: 11, answered: 20, low: 4 },
  total: null,
  page: 1,
  pageSize: 25,
  paging: 'prev-next',
  hasNext: false,
};
const full: ReviewStats = {
  windows: [
    { days: 30, reviews: 12, averageHundredths: 450 },
    { days: 90, reviews: 31, averageHundredths: 427 },
  ],
  answers: {
    days: 90,
    reviews: 31,
    answered: 20,
    answeredBasisPoints: 6452,
    averageReplySeconds: 5 * 3600,
  },
  arrival: {
    days: 90,
    answers: 24,
    minimumAnswers: 10,
    shown: true,
    okBasisPoints: 9167,
    reasons: [
      { code: 'damaged', count: 1 },
      { code: 'temperature', count: 1 },
    ],
  },
};
const stats: ReviewStats =
  scenario === 'waiting'
    ? {
        ...full,
        arrival: {
          days: 90,
          answers: 4,
          minimumAnswers: 10,
          shown: false,
          okBasisPoints: null,
          reasons: [],
        },
      }
    : scenario === 'empty'
      ? {
          windows: [
            { days: 30, reviews: 0, averageHundredths: null },
            { days: 90, reviews: 0, averageHundredths: null },
          ],
          answers: {
            days: 90,
            reviews: 0,
            answered: 0,
            answeredBasisPoints: null,
            averageReplySeconds: null,
          },
          arrival: {
            days: 90,
            answers: 0,
            minimumAnswers: 10,
            shown: false,
            okBasisPoints: null,
            reasons: [],
          },
        }
      : full;
const templates: ReplyTemplatesAnswer = {
  items:
    scenario === 'empty'
      ? []
      : [
          {
            id: '0190a000-0000-7000-8000-0000000000e1',
            name: 'Thanks',
            body: 'Thank you for your review! We are glad you enjoyed it.',
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
          {
            id: '0190a000-0000-7000-8000-0000000000e2',
            name: 'Sorry, arrived warm',
            body: 'We are sorry your order arrived warm. We now pack chilled items with ice packs and a cooler sleeve.',
            createdAt: '2026-12-02T00:00:00.000Z',
            updatedAt: '2026-12-02T00:00:00.000Z',
          },
        ],
  max: 20,
};
window.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const body = url.includes('reply-templates')
    ? templates
    : url.includes('saved-filters')
      ? { items: [] }
      : page;
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-6xl p-4 md:p-6">
      <PageHeader
        title="Reviews"
        className="mb-4"
        actions={<SavedRepliesButton csrfToken="tok" />}
      />
      <ReviewsStats stats={stats} />
      <ReviewsList
        initial={page}
        paging="prev-next"
        accountId="0190a000-0000-7000-8000-0000000000f1"
        marketId="AU"
        csrfToken="tok"
        timeZone={null}
      />
    </main>
  </NextIntlClientProvider>,
);

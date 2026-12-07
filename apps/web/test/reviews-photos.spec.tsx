// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { ProductReviews } from '../src/reviews/product-reviews.tsx';
import { ownReviewOf, reviewsPageOf } from '../src/reviews/reviews-model.ts';
import { OrderReviewForm } from '../src/reviews/order-review-form.tsx';
import { ReviewForm } from '../src/reviews/review-form.tsx';
import { publicReviewPhotoUrl, ownReviewPhotoUrl } from '../src/reviews/review-photos.ts';
import type * as shrinkPhotoModule from '../src/reviews/shrink-photo.ts';
import { targetSize } from '../src/reviews/shrink-photo.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';

// Photos on reviews (reviews v2 phase 6) on the buyer site: the URLs the page builds, the product
// page's strip, "With photos" filter and the photos of each review, and the review form's photo
// part, against a faked API. The browser's shrinking is faked: jsdom draws no picture.

vi.mock('../src/reviews/shrink-photo.ts', async (original) => ({
  ...(await original<typeof shrinkPhotoModule>()),
  shrinkPhoto: vi.fn((file: File) =>
    Promise.resolve(
      file.type === 'image/gif'
        ? { kind: 'refused', reason: 'type' }
        : { kind: 'ok', data: `BASE64-${file.name}`, preview: `blob:preview-${file.name}` },
    ),
  ),
}));

const PRODUCT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const REVIEW_A = 'aaaaaaaa-2222-4333-8444-555555555555';
const REVIEW_B = 'bbbbbbbb-2222-4333-8444-555555555555';
const PHOTO_1 = '0190a000-0000-7000-8000-0000000000f1';
const PHOTO_2 = '0190a000-0000-7000-8000-0000000000f2';
const BASE = { origin: 'https://img.example.test', marketId: 'AU' };

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
let calls: { method: string; path: string; body: unknown }[];
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const path = url.replace(/^\/api\//, '');
  calls.push({
    method,
    path,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  });
  const { status, body } = answers[`${method} ${path}`] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const publicReview = (id: string, extra: object = {}) => ({
  id,
  rating: 5,
  title: 'Fresh',
  body: 'Arrived cold.',
  locale: 'en',
  author: { kind: 'verified-buyer' },
  boughtFrom: { offerId: OFFER, sellerId: SELLER },
  publishedOn: '2026-10-12',
  editedOn: null,
  helpfulCount: 0,
  reply: null,
  ...extra,
});
const own = (extra: object = {}) => ({
  id: REVIEW_A,
  productId: PRODUCT,
  offerId: OFFER,
  sellerId: SELLER,
  rating: 4,
  title: 'Good',
  body: 'Would buy again.',
  anonymous: false,
  status: 'published',
  editableUntil: '2099-01-01T00:00:00.000Z',
  ...extra,
});
const SUMMARY = {
  count: 2,
  averageTimes100: 450,
  histogram: [0, 0, 0, 1, 1],
  shown: true,
  reportReasons: [],
  tagCounts: [],
  photos: {
    uploads: 3,
    reviewsWithPhotos: 1,
    strip: [
      { id: PHOTO_1, reviewId: REVIEW_A, width: 1280, height: 960 },
      { id: PHOTO_2, reviewId: REVIEW_A, width: 960, height: 1280 },
    ],
  },
};
const SESSION = {
  status: 200,
  body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
};

const intl = (children: ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    {children}
  </NextIntlClientProvider>
);

beforeEach(() => {
  calls = [];
  answers = {};
  forgetCsrfToken();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('URL', Object.assign(URL, { revokeObjectURL: () => undefined }));
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('review photo URLs', () => {
  it('builds public URLs on the photo origin for a UUID only, and own URLs through the relay', () => {
    const url = publicReviewPhotoUrl(BASE)!;
    expect(url(PHOTO_1, 'thumb')).toBe(
      `https://img.example.test/reviews/public-photos/AU/${PHOTO_1}/thumb`,
    );
    expect(url('../../etc', 'large')).toBeUndefined();
    expect(publicReviewPhotoUrl(null)).toBeNull();
    expect(publicReviewPhotoUrl({ origin: BASE.origin, marketId: 'au/x' })).toBeNull();
    expect(ownReviewPhotoUrl(PHOTO_2.toUpperCase(), 'large')).toBe(
      `/api/reviews/me/photos/${PHOTO_2}/large`,
    );
    expect(ownReviewPhotoUrl('x', 'thumb')).toBeUndefined();
  });

  it('shrinks to at most 1600 px on the longest side and never enlarges', () => {
    expect(targetSize(4032, 3024)).toEqual({ width: 1600, height: 1200 });
    expect(targetSize(1000, 3000)).toEqual({ width: 533, height: 1600 });
    expect(targetSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

describe('product page photos', () => {
  const draw = (summary: object = SUMMARY, base: typeof BASE | null = BASE) =>
    render(
      intl(
        <StoreProvider>
          <ProductReviews
            productId={PRODUCT}
            summary={summary as never}
            initial={reviewsPageOf({
              reviews: [
                publicReview(REVIEW_A, {
                  photos: [
                    { id: PHOTO_1, width: 1280, height: 960 },
                    { id: PHOTO_2, width: 960, height: 1280 },
                  ],
                }),
                publicReview(REVIEW_B, { title: 'No photo here' }),
              ],
              nextCursor: null,
            })!}
            sellers={{}}
            photoBase={base}
          />
        </StoreProvider>,
      ),
    );

  it('shows the strip above the list and opens a photo large, with Next', () => {
    draw();
    expect(screen.getByRole('heading', { name: "Buyers' photos" })).toBeTruthy();
    const open = screen.getAllByRole('button', { name: 'Open photo 1 of 2' });
    // The strip and the review each show the two photos.
    expect(open).toHaveLength(2);
    const thumb = open[0]!.querySelector('img')!;
    expect(thumb.getAttribute('src')).toBe(
      `https://img.example.test/reviews/public-photos/AU/${PHOTO_1}/thumb`,
    );
    fireEvent.click(open[0]!);
    const large = screen.getByRole('img', { name: "Buyer's photo 1 of 2" });
    expect(large.getAttribute('src')).toBe(
      `https://img.example.test/reviews/public-photos/AU/${PHOTO_1}/large`,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Next' })[0]!);
    expect(screen.getByRole('img', { name: "Buyer's photo 2 of 2" }).getAttribute('src')).toBe(
      `https://img.example.test/reviews/public-photos/AU/${PHOTO_2}/large`,
    );
  });

  it('filters to reviews with photos through the site route, and back', async () => {
    answers[`GET product-reviews/${PRODUCT}?photos=with`] = {
      status: 200,
      body: {
        reviews: [publicReview(REVIEW_A, { title: 'Only with photos' })],
        nextCursor: null,
      },
    };
    draw();
    const chip = screen.getByRole('button', { name: 'Show only reviews with photos (1)' });
    fireEvent.click(chip);
    expect(await screen.findByText('Only with photos')).toBeTruthy();
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('No photo here')).toBeNull();
    fireEvent.click(chip);
    expect(await screen.findByText('No photo here')).toBeTruthy();
    expect(calls.filter((c) => c.path.startsWith('product-reviews'))).toHaveLength(1);
  });

  it('shows no photo, strip or filter without a photo origin, or while the Market shows none', () => {
    draw(SUMMARY, null);
    expect(screen.queryByRole('heading', { name: "Buyers' photos" })).toBeNull();
    expect(screen.queryByRole('button', { name: /with photos/ })).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    cleanup();
    draw({ ...SUMMARY, photos: { uploads: 0, reviewsWithPhotos: 0, strip: [] } });
    expect(screen.queryByRole('heading', { name: "Buyers' photos" })).toBeNull();
    expect(screen.queryByRole('button', { name: /with photos/ })).toBeNull();
  });
});

describe('review form photos', () => {
  const pick = (names: string[], type = 'image/jpeg') => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: names.map((name) => new File(['x'], name, { type })) },
    });
  };

  it('saves the review, then sends each picked photo, and says the review is being checked', async () => {
    answers['GET identity/customer/session'] = SESSION;
    answers['POST reviews/products'] = {
      status: 201,
      body: { outcome: 'created', review: own() },
    };
    answers[`POST reviews/products/${REVIEW_A}/photos`] = {
      status: 201,
      body: own({ status: 'held', photos: [{ id: PHOTO_1, width: 1280, height: 960 }] }),
    };
    const saved = vi.fn();
    render(
      intl(
        <ReviewForm
          productId={PRODUCT}
          productName="Lamb mince"
          photosMax={2}
          onSaved={saved}
          onCancel={() => undefined}
        />,
      ),
    );
    expect(screen.getByText(/Location and camera details are removed/)).toBeTruthy();
    pick(['a.jpg', 'b.jpg', 'c.jpg']);
    expect(await screen.findByRole('img', { name: 'New photo 2' })).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'New photo 3' })).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toMatch(/Only 2 photos/);
    expect(screen.getByText(/all 2 photos a review can have/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '4 stars' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    const uploads = calls.filter((c) => c.path === `reviews/products/${REVIEW_A}/photos`);
    expect(uploads.map((c) => c.body)).toEqual([
      { data: 'BASE64-a.jpg' },
      { data: 'BASE64-b.jpg' },
    ]);
    expect(saved.mock.calls[0]?.[0]).toMatchObject({ status: 'held' });
    expect((await screen.findByRole('status')).textContent).toMatch(/being checked/);
  });

  it('says how many photos failed while the review itself was saved', async () => {
    answers['GET identity/customer/session'] = SESSION;
    answers['POST reviews/products'] = { status: 201, body: { outcome: 'created', review: own() } };
    answers[`POST reviews/products/${REVIEW_A}/photos`] = {
      status: 422,
      body: { code: 'file.infected' },
    };
    render(
      intl(
        <ReviewForm
          productId={PRODUCT}
          productName="Lamb mince"
          photosMax={3}
          onSaved={() => undefined}
          onCancel={() => undefined}
        />,
      ),
    );
    pick(['a.jpg']);
    await screen.findByRole('img', { name: 'New photo 1' });
    fireEvent.click(screen.getByRole('radio', { name: '5 stars' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/One photo couldn't be saved/);
  });

  it('refuses a file that is not a photo, and sends nothing for it', async () => {
    render(
      intl(
        <ReviewForm
          productId={PRODUCT}
          productName="Lamb mince"
          photosMax={3}
          onSaved={() => undefined}
          onCancel={() => undefined}
        />,
      ),
    );
    pick(['a.gif'], 'image/gif');
    expect((await screen.findByRole('alert')).textContent).toMatch(/JPEG, PNG or WebP/);
    expect(screen.queryByRole('img', { name: /New photo/ })).toBeNull();
  });

  it('shows the own photos on an edit and takes a marked one off only when saved', async () => {
    answers['GET identity/customer/session'] = SESSION;
    const existing = ownReviewOf(
      own({
        photos: [
          { id: PHOTO_1, width: 1280, height: 960 },
          { id: PHOTO_2, width: 1280, height: 960 },
        ],
      }),
    )!;
    answers[`PATCH reviews/products/${REVIEW_A}`] = { status: 200, body: own({ photos: [] }) };
    answers[`DELETE reviews/products/${REVIEW_A}/photos/${PHOTO_2}`] = {
      status: 200,
      body: own({ photos: [{ id: PHOTO_1, width: 1280, height: 960 }] }),
    };
    render(
      intl(
        <ReviewForm
          productId={PRODUCT}
          productName="Lamb mince"
          existing={existing}
          photosMax={3}
          onSaved={() => undefined}
          onCancel={() => undefined}
        />,
      ),
    );
    const second = screen.getByRole('img', { name: 'Your photo 2' });
    expect(second.getAttribute('src')).toBe(`/api/reviews/me/photos/${PHOTO_2}/thumb`);
    const item = second.closest('li')!;
    fireEvent.click(within(item).getByRole('button', { name: 'Remove' }));
    expect(within(item).getByRole('button', { name: 'Keep' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([
        `reviews/products/${REVIEW_A}/photos/${PHOTO_2}`,
      ]),
    );
  });

  it('shows no photo part while the Market takes no photos', () => {
    render(
      intl(
        <ReviewForm
          productId={PRODUCT}
          productName="Lamb mince"
          onSaved={() => undefined}
          onCancel={() => undefined}
        />,
      ),
    );
    expect(screen.queryByText('Photos (optional)')).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});

describe('order form photos', () => {
  const ORDER = {
    sellerOrderId: '11111111-2222-4333-8444-555555555555',
    sellerId: '886313e1-3b8a-5372-9b90-0c9aee199e5d',
    deliveredAt: '2026-10-25T00:00:00.000Z',
    windowEndsAt: '2026-12-24T00:00:00.000Z',
    rateSeller: false,
    products: [
      {
        productId: PRODUCT,
        offerId: '0f8fad5b-d9cb-469f-a165-70867728950e',
        sellerId: '886313e1-3b8a-5372-9b90-0c9aee199e5d',
        sellerOrderId: '11111111-2222-4333-8444-555555555555',
        deliveredAt: '2026-10-25T00:00:00.000Z',
        windowEndsAt: '2026-12-24T00:00:00.000Z',
      },
    ],
  };
  const drawOrderForm = (photosMax: number, onDone = vi.fn()) => {
    render(
      intl(
        <OrderReviewForm
          order={ORDER}
          productName={() => 'Lamb mince'}
          sellerName="Halal Corner"
          quickTags={{ offered: [], max: 0 }}
          photosMax={photosMax}
          onDone={onDone}
          onCancel={() => undefined}
        />,
      ),
    );
    return onDone;
  };

  it('offers photos once a product has stars, and sends them after its review is saved', async () => {
    answers['GET identity/customer/session'] = SESSION;
    answers['POST reviews/products'] = { status: 201, body: { outcome: 'created', review: own() } };
    answers[`POST reviews/products/${REVIEW_A}/photos`] = {
      status: 201,
      body: own({ status: 'held', photos: [{ id: PHOTO_1, width: 1280, height: 960 }] }),
    };
    const onDone = drawOrderForm(3);
    expect(document.querySelector('input[type="file"]')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: '5 stars for Lamb mince' }));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByRole('img', { name: 'New photo 1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const writes = calls.filter((c) => c.method !== 'GET').map((c) => c.path);
    expect(writes).toEqual(['reviews/products', `reviews/products/${REVIEW_A}/photos`]);
    expect(onDone.mock.calls[0]?.[0]).toMatchObject({ held: 1, published: 0, photoProblems: 0 });
  });

  it('counts a photo that could not be added, and shows no photo part while photos are off', async () => {
    answers['GET identity/customer/session'] = SESSION;
    answers['POST reviews/products'] = { status: 201, body: { outcome: 'created', review: own() } };
    answers[`POST reviews/products/${REVIEW_A}/photos`] = {
      status: 422,
      body: { code: 'file.infected' },
    };
    const onDone = drawOrderForm(3);
    fireEvent.click(screen.getByRole('radio', { name: '5 stars for Lamb mince' }));
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    await screen.findByRole('img', { name: 'New photo 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(onDone.mock.calls[0]?.[0]).toMatchObject({ photoProblems: 1 });
    cleanup();
    drawOrderForm(0);
    fireEvent.click(screen.getByRole('radio', { name: '5 stars for Lamb mince' }));
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { cardRatingOf, forgetCardRatings } from '../src/reviews/card-ratings.ts';
import { CardStars } from '../src/reviews/card-stars.tsx';

// The stars on product cards: one request for the cards of a moment, a minute of memory, and
// nothing shown for a product without a review or while reviews are off.

const A = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const B = '0f8fad5b-d9cb-469f-a165-70867728950e';
const C = '886313e1-3b8a-5372-9b90-0c9aee199e5d';

let urls: string[];
let answer: { status: number; body: unknown };
const fetchMock = vi.fn((url: string) => {
  urls.push(url);
  return Promise.resolve(
    new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

beforeEach(() => {
  urls = [];
  answer = {
    status: 200,
    body: { ratings: [{ productId: A, count: 12, averageTimes100: 450 }] },
  };
  forgetCardRatings();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

describe('card ratings', () => {
  it('sends the asks of one moment as one request and leaves out a product without reviews', async () => {
    const [a, b] = await Promise.all([cardRatingOf(A), cardRatingOf(B)]);
    expect(urls).toEqual([`/api/product-ratings?ids=${A},${B}`]);
    expect(a).toEqual({ productId: A, count: 12, averageTimes100: 450 });
    expect(b).toBeNull();
  });

  it('keeps an answer for a minute and never asks for a sample id', async () => {
    await cardRatingOf(A);
    await cardRatingOf(A);
    expect(await cardRatingOf('lamb-mince')).toBeNull();
    expect(urls).toHaveLength(1);
  });

  it('remembers that reviews are off, so a page of cards makes one request', async () => {
    answer = { status: 404, body: { code: 'reviews.disabled' } };
    expect(await cardRatingOf(A)).toBeNull();
    expect(await cardRatingOf(C)).toBeNull();
    expect(urls).toHaveLength(1);
  });

  it('shows nothing on a failed or malformed answer, and asks again next time', async () => {
    answer = { status: 503, body: { code: 'reviews.unavailable' } };
    expect(await cardRatingOf(A)).toBeNull();
    answer = { status: 200, body: { ratings: [{ productId: A, count: 0, averageTimes100: 0 }] } };
    expect(await cardRatingOf(A)).toBeNull();
    expect(urls).toHaveLength(2);
  });
});

describe('the stars line of a card', () => {
  const draw = (id: string) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <CardStars productId={id} />
      </NextIntlClientProvider>,
    );

  it('shows the average with one decimal and the number of reviews', async () => {
    draw(A);
    expect(await screen.findByText('4.5 (12)')).toBeTruthy();
    expect(screen.getByRole('img', { name: '4.5 out of 5 stars' })).toBeTruthy();
  });

  it('shows nothing for a product without a review', async () => {
    const view = draw(B);
    await waitFor(() => expect(urls).toHaveLength(1));
    expect(view.container.textContent).toBe('');
  });
});

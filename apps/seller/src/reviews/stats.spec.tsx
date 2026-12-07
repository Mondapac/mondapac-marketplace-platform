// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { ReviewsStats } from './stats.tsx';
import type { ReviewStats } from './types.ts';

// The numbers on top of the Reviews page: ratings, the share answered with its reply time, and the
// arrival share, which waits for the Market minimum of answers.

const stats = (over: Partial<ReviewStats> = {}): ReviewStats => ({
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
  ...over,
});
const mount = (value: ReviewStats) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <ReviewsStats stats={value} />
    </NextIntlClientProvider>,
  );
const tile = (label: RegExp) => {
  const term = screen.getByText(label);
  return within(term.parentElement as HTMLElement);
};
afterEach(cleanup);

describe('reviews statistics', () => {
  it('shows the averages, the share answered with its time and the arrival share with reasons', () => {
    mount(stats());
    expect(screen.getByRole('region', { name: 'Review statistics' })).toBeTruthy();
    expect(tile(/Average rating, last 30 days/).getByText('4.5 out of 5')).toBeTruthy();
    expect(tile(/Average rating, last 30 days/).getByText('12 reviews')).toBeTruthy();
    expect(tile(/Average rating, last 90 days/).getByText('4.3 out of 5')).toBeTruthy();
    const answered = tile(/Reviews you answered, last 90 days/);
    expect(answered.getByText('65%')).toBeTruthy();
    expect(answered.getByText(/20 of 31 reviews · average reply time 5 hours/)).toBeTruthy();
    const arrival = tile(/Arrived in good order, last 90 days/);
    expect(arrival.getByText('92%')).toBeTruthy();
    expect(arrival.getByText(/About 24 answers · Damaged 1 · Temperature 1/)).toBeTruthy();
  });

  it('says there is no data instead of a zero when nothing has been rated or answered', () => {
    mount(
      stats({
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
      }),
    );
    expect(screen.getAllByText('No data')).toHaveLength(4);
    expect(screen.getAllByText('No reviews')).toHaveLength(2);
  });

  it('keeps the arrival share back below the minimum and says why, with no reason shown', () => {
    mount(
      stats({
        arrival: {
          days: 90,
          answers: 4,
          minimumAnswers: 10,
          shown: false,
          okBasisPoints: null,
          reasons: [],
        },
      }),
    );
    const arrival = tile(/Arrived in good order/);
    expect(arrival.getByText('No data')).toBeTruthy();
    expect(arrival.getByText(/Shown from 10 answers \(4 so far\)/)).toBeTruthy();
    expect(screen.queryByText(/Damaged/)).toBeNull();
  });

  it('words a slow reply in days', () => {
    mount(stats({ answers: { ...stats().answers, averageReplySeconds: 3 * 24 * 3600 } }));
    expect(screen.getByText(/average reply time 3 days/)).toBeTruthy();
  });
});

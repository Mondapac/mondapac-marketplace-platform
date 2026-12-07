import { Temporal } from '@mondapac/shared-kernel';
import { computeSellerStats } from './seller-stats';

const NOW = Temporal.Instant.from('2026-12-07T12:00:00Z');
const daysAgo = (days: number) => NOW.subtract({ hours: days * 24 });

describe('computeSellerStats', () => {
  it('averages over 30 and 90 days in hundredths, null with no review', () => {
    const stats = computeSellerStats({
      now: NOW,
      reviews: [
        { rating: 5, publishedAt: daysAgo(1), repliedAt: null },
        { rating: 4, publishedAt: daysAgo(10), repliedAt: null },
        { rating: 1, publishedAt: daysAgo(60), repliedAt: null },
        { rating: 1, publishedAt: daysAgo(120), repliedAt: null },
      ],
      arrival: [],
      minimumAnswers: 10,
    });
    expect(stats.windows).toEqual([
      { days: 30, reviews: 2, averageHundredths: 450 },
      { days: 90, reviews: 3, averageHundredths: 333 },
    ]);
    const empty = computeSellerStats({ now: NOW, reviews: [], arrival: [], minimumAnswers: 10 });
    expect(empty.windows.map((w) => w.averageHundredths)).toEqual([null, null]);
    expect(empty.answers).toMatchObject({ answeredBasisPoints: null, averageReplySeconds: null });
  });

  it('counts the share answered and the mean time to the first reply over 90 days', () => {
    const stats = computeSellerStats({
      now: NOW,
      reviews: [
        { rating: 5, publishedAt: daysAgo(5), repliedAt: daysAgo(5).add({ hours: 2 }) },
        { rating: 3, publishedAt: daysAgo(6), repliedAt: daysAgo(6).add({ hours: 4 }) },
        { rating: 2, publishedAt: daysAgo(7), repliedAt: null },
        { rating: 2, publishedAt: daysAgo(8), repliedAt: null },
        { rating: 5, publishedAt: daysAgo(200), repliedAt: null },
      ],
      arrival: [],
      minimumAnswers: 10,
    });
    expect(stats.answers).toEqual({
      days: 90,
      reviews: 4,
      answered: 2,
      answeredBasisPoints: 5000,
      averageReplySeconds: 3 * 3600,
    });
  });

  it('hides the arrival share and reasons below the Market minimum of answers', () => {
    const below = computeSellerStats({
      now: NOW,
      reviews: [],
      arrival: [
        { arrivedOk: true, reasonCode: null, count: 7 },
        { arrivedOk: false, reasonCode: 'damaged', count: 2 },
      ],
      minimumAnswers: 10,
    });
    expect(below.arrival).toEqual({
      days: 90,
      answers: 9,
      minimumAnswers: 10,
      shown: false,
      okBasisPoints: null,
      reasons: [],
    });
  });

  it('shows the share and the reasons in the closed order from the minimum', () => {
    const shown = computeSellerStats({
      now: NOW,
      reviews: [],
      arrival: [
        { arrivedOk: true, reasonCode: null, count: 16 },
        { arrivedOk: false, reasonCode: 'temperature', count: 2 },
        { arrivedOk: false, reasonCode: 'damaged', count: 1 },
        { arrivedOk: false, reasonCode: null, count: 1 },
        { arrivedOk: null, reasonCode: null, count: 30 },
      ],
      minimumAnswers: 10,
    });
    expect(shown.arrival).toMatchObject({
      answers: 20,
      shown: true,
      okBasisPoints: 8000,
      reasons: [
        { code: 'damaged', count: 5 },
        { code: 'temperature', count: 5 },
      ],
    });
  });

  it('moves in steps of 5, so one more answer never changes what the shop reads', () => {
    const at = (ok: number, bad: number) =>
      computeSellerStats({
        now: NOW,
        reviews: [],
        arrival: [
          { arrivedOk: true, reasonCode: null, count: ok },
          { arrivedOk: false, reasonCode: 'damaged', count: bad },
        ],
        minimumAnswers: 10,
      }).arrival;
    // 40 answers, 36 fine (90%): one more "fine" or one more "problem" keeps the shown numbers.
    expect(at(36, 4)).toMatchObject({ answers: 40, okBasisPoints: 9000 });
    expect(at(37, 4)).toMatchObject({ answers: 40, okBasisPoints: 9000 });
    expect(at(36, 5)).toMatchObject({ answers: 40, okBasisPoints: 9000 });
    expect(at(36, 4).reasons).toEqual([{ code: 'damaged', count: 5 }]);
  });
});

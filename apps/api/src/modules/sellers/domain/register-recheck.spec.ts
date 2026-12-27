import { recheckBatchSize, recheckCoversAll, recheckDailyShare } from './register-recheck';

// The spread of the monthly register check over the hours of the month and half of the daily budget.

const LIMITS = { marketDailyBudget: 1000, maxResultAgeDays: 30 };
const load = (approved: number, askedLastHour = 0, askedLastDay = 0) => ({
  approved,
  askedLastHour,
  askedLastDay,
});

describe('the spread of the monthly register check', () => {
  it.each([
    [0, 0],
    [1, 1],
    [480, 1],
    [481, 2],
    [4_800, 10],
    // Half of 1,000 calls over 24 hours, however many sellers wait.
    [100_000, 21],
  ])('asks about an even part of %i sellers each hour: %i', (approved, batch) => {
    expect(recheckBatchSize(load(approved), LIMITS)).toBe(batch);
  });

  it('counts what other runs already asked in the hour and in the day', () => {
    expect(recheckBatchSize(load(4_800, 4), LIMITS)).toBe(6);
    expect(recheckBatchSize(load(4_800, 12), LIMITS)).toBe(0);
    expect(recheckBatchSize(load(100_000, 0, 495), LIMITS)).toBe(5);
    expect(recheckBatchSize(load(100_000, 0, 500), LIMITS)).toBe(0);
  });

  it('never takes more than half of the budget, and none of a budget of one', () => {
    expect(recheckDailyShare(LIMITS)).toBe(500);
    expect(recheckBatchSize(load(10), { ...LIMITS, marketDailyBudget: 1 })).toBe(0);
  });

  it('knows when the share is too small for the month', () => {
    expect(recheckCoversAll(15_000, LIMITS)).toBe(true);
    expect(recheckCoversAll(15_001, LIMITS)).toBe(false);
  });
});

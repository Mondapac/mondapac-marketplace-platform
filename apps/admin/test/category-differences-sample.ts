import type { CategoriesPage, CategoryPreview } from '../src/commission-settings/category-types.ts';

const NEXT_START = '2027-02-28T14:00:00Z';

/** Nothing decided yet: three categories, the general rate of 15%. */
export const NO_DIFFERENCES: CategoriesPage = {
  now: '2026-12-27T02:00:00Z',
  timeZone: 'Australia/Brisbane',
  maxDifferenceBps: 3000,
  generalRateBps: 1500,
  generalNext: null,
  differences: [],
  categories: [
    { id: 'pantry', path: 'Pantry', effectiveBps: 0 },
    { id: 'dates', path: 'Pantry > Dates', effectiveBps: 0 },
    { id: 'meat', path: 'Meat and poultry', effectiveBps: 0 },
  ],
  versions: [],
  sellersWithOwnRate: 14,
};

/** Meat has a difference; a change of Dates waits; one category is archived. */
export const SOME_DIFFERENCES: CategoriesPage = {
  ...NO_DIFFERENCES,
  generalNext: { rateBps: 1600, startsAt: '2027-03-31T14:00:00Z' },
  categories: [
    { id: 'pantry', path: 'Pantry', effectiveBps: 0 },
    { id: 'dates', path: 'Pantry > Dates', effectiveBps: 0 },
    { id: 'meat', path: 'Meat and poultry', effectiveBps: -300 },
    { id: 'lamb', path: 'Meat and poultry > Lamb', effectiveBps: -300 },
  ],
  differences: [
    {
      ...{ categoryId: 'dates', path: 'Pantry > Dates', inUse: true, differenceBps: null },
      ...{ since: null, versionId: 'd0' },
      next: {
        ...{ id: 'd1', differenceBps: 250, startsAt: NEXT_START },
        ...{ cancellable: true, sellersTold: true },
      },
    },
    {
      ...{ categoryId: 'meat', path: 'Meat and poultry', inUse: true, differenceBps: -300 },
      ...{ since: '2026-11-30T14:00:00Z', versionId: 'm1', next: null },
    },
    {
      ...{ categoryId: 'toys', path: 'Toys', inUse: false, differenceBps: 100 },
      ...{ since: '2026-10-31T14:00:00Z', versionId: 't1', next: null },
    },
    // Taken away again: only the history tells of it.
    {
      ...{ categoryId: 'lamb', path: 'Meat and poultry > Lamb', inUse: true, differenceBps: null },
      ...{ since: '2026-12-01T14:00:00Z', versionId: 'l2', next: null },
    },
  ],
  versions: [
    {
      ...{ id: 'd1', categoryId: 'dates', categoryPath: 'Pantry > Dates', differenceBps: 250 },
      ...{ startsAt: NEXT_START, state: 'scheduled', reason: 'Dates sell without promotion' },
      ...{ scheduledAt: '2026-12-27T01:00:00Z', scheduledBy: 'Sara Karimi', cancelled: null },
    },
    {
      ...{ id: 'm1', categoryId: 'meat', categoryPath: 'Meat and poultry', differenceBps: -300 },
      ...{ startsAt: '2026-11-30T14:00:00Z', state: 'in-force' },
      ...{ reason: 'Fresh meat has thin margins', scheduledAt: '2026-11-26T01:00:00Z' },
      ...{ scheduledBy: 'John Smith', cancelled: null },
    },
  ],
};

/** What a change of Dates to 2.5 points more does. */
export const CATEGORY_PREVIEW: CategoryPreview = {
  ...{ categoryId: 'dates', categoryPath: 'Pantry > Dates', before: null, after: 250 },
  ...{ rateBefore: 1500, rateAfter: 1750, categoriesBelow: 3, direction: 'worse' },
  ...{ noticeHours: 720, startsAt: NEXT_START, earliestDay: '2027-01-27', tooEarly: false },
  ...{ subject: 'category-difference:abc', timeZone: 'Australia/Brisbane' },
  sellers: { touched: 186, all: 200 },
};

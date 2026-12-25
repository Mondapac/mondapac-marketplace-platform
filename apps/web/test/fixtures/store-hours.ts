/** One store of `GET sellers/store-openings` as the API answers it: open from 10 to 7 every day. */
export const openingOf = (sellerId: string, over: object = {}) => ({
  sellerId,
  zone: 'Australia/Brisbane',
  status: 'open',
  openNow: true,
  closesAt: '2027-01-05T09:00:00Z',
  opensAt: null,
  changesAt: '2027-01-05T09:00:00Z',
  extraMinutes: null,
  takesOrdersForLater: null as boolean | null,
  week: [1, 2, 3, 4, 5, 6, 7].map((startDay) => ({
    startDay,
    startMinute: 600,
    lengthMinutes: 540,
  })),
  specialDays: [],
  closedDays: null,
  ...over,
});

/** Closed until 10:00 the next morning. */
export const CLOSED_NOW = {
  openNow: false,
  closesAt: null,
  opensAt: '2027-01-06T00:00:00Z',
  changesAt: '2027-01-06T00:00:00Z',
};

/** The whole answer, given at noon in Brisbane on Tuesday 5 January 2027. */
export const openingsOf = (...stores: ReturnType<typeof openingOf>[]) => ({
  enabled: true,
  asOf: '2027-01-05T02:00:00Z',
  stores,
});

import type { CampaignReport, CampaignResults } from './report-types.ts';

// The results of a made-up campaign, shared by the specs and the screenshots.

export const RESULTS: CampaignResults = {
  status: 'ready',
  minimum: 0,
  orders: 86,
  leftOut: { cancelled: 3, refunded: 1, waiting: 4 },
  bySource: { links: null, partners: null, discountOnly: 42 },
  sources: [],
  figures: {
    sales: '688000',
    salesIncomplete: false,
    averageOrder: '8000',
    buyers: { newBuyers: 31, repeatOrders: 50, unknownOrders: 5 },
    platformCost: '61500',
    sellersCost: '22050',
  },
};

export const REPORT: CampaignReport = {
  state: 'RUNNING',
  countsLinks: true,
  currency: 'AUD',
  generatedAt: '2027-02-24T01:35:00Z',
  results: RESULTS,
  margin: {
    status: 'complete',
    reason: null,
    net: '-10320',
    perOrder: '-126',
    counted: 82,
    orders: 90,
  },
};

const NO_MARGIN = { reason: null, net: null, perOrder: null, counted: null, orders: null };

/** The answer without figures: too few orders, or one of the reasons a campaign has none. */
export const withoutFigures = (
  status: Exclude<CampaignResults['status'], 'ready'>,
  patch: Partial<CampaignResults> = {},
): CampaignReport => ({
  ...REPORT,
  results: {
    status,
    minimum: status === 'not-enough-data' ? 5 : 0,
    orders: null,
    leftOut: null,
    bySource: null,
    sources: [],
    figures: null,
    ...patch,
  },
  margin: { ...NO_MARGIN, status },
});

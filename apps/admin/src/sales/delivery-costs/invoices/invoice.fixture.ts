// Synthetic courier invoices for the tests and the screenshots: the invoice of the design (12
// problems, 141 matched lines), and the answers of the list routes for it.

import type { FileAnswer } from './add-model.ts';
import type {
  Invoice,
  InvoiceDetail,
  InvoiceLine,
  InvoiceListAnswer,
  LineResult,
} from './invoice-types.ts';

// Joined, not a template: bff-client-calls.spec.ts would read a template as a path with half an id.
export const idOf = (n: number): string =>
  ['0190a000-0000-7000-8000', String(n).padStart(12, '0')].join('-');

export const invoice = (n: number, over: Partial<Invoice> = {}): Invoice => ({
  id: idOf(n),
  fleet: 'uber_direct',
  number: `UD-2026-118${n}`,
  issuedOn: '2026-12-23',
  status: 'open',
  currency: 'AUD',
  totalMinor: '192620',
  fileTotalMinor: '192620',
  estimateMinor: '186600',
  differenceMinor: '6020',
  estimatedCount: 148,
  unknownEstimateCount: 0,
  lineCount: 153,
  undecidedCount: 10,
  periodFrom: '2026-12-01',
  periodTo: '2026-12-23',
  version: 3,
  createdAt: '2026-12-23T04:00:00Z',
  confirmedAt: null,
  voidedAt: null,
  ...over,
});

export const INVOICES: readonly Invoice[] = [
  invoice(3),
  invoice(4, {
    fleet: 'mondapac_drive',
    number: 'DRV-0412',
    status: 'confirmed',
    undecidedCount: 0,
    totalMinor: '51240',
    fileTotalMinor: '51240',
    estimateMinor: '51240',
    differenceMinor: '0',
    periodFrom: '2026-12-16',
    periodTo: '2026-12-22',
    confirmedAt: '2026-12-23T05:00:00Z',
  }),
  invoice(5, {
    fleet: 'zoom2u',
    number: 'Z2U-77810',
    undecidedCount: 0,
    totalMinor: '31890',
    fileTotalMinor: '31890',
    estimateMinor: '31650',
    differenceMinor: '240',
    periodFrom: '2026-12-01',
    periodTo: '2026-12-15',
  }),
  invoice(6, {
    fleet: 'auspost',
    number: 'AP-55120',
    totalMinor: '17400',
    fileTotalMinor: '17900',
    estimateMinor: '17400',
    differenceMinor: '0',
    periodFrom: null,
    periodTo: null,
  }),
  invoice(7, {
    number: 'UD-2026-1121',
    status: 'voided',
    totalMinor: '98420',
    fileTotalMinor: '98420',
    estimateMinor: '98730',
    differenceMinor: '-310',
    periodFrom: '2026-11-01',
    periodTo: '2026-11-30',
    voidedAt: '2026-12-02T01:00:00Z',
  }),
];

export const invoiceList = (items: readonly Invoice[] = INVOICES): InvoiceListAnswer => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 25,
  paging: 'pages',
  hasNext: false,
  counts: { all: 5, 'not-finished': 3, confirmed: 1, voided: 1 },
  currency: 'AUD',
  fleets: ['mondapac_drive', 'uber_direct', 'zoom2u', 'auspost'],
});

export const DETAIL: InvoiceDetail = {
  ...invoice(3),
  counts: {
    problems: 12,
    'price-different': 7,
    'extra-charge': 2,
    'not-found': 2,
    'already-billed': 1,
    matched: 141,
    all: 153,
  },
  decidedCount: 2,
  disputedCount: 1,
  voidReason: null,
  gst: {
    none: false,
    knownMinor: '0',
    unknownCount: 153,
    fromMinor: '0',
    toMinor: '192620',
    entered: null,
  },
  notOnInvoiceCount: 4,
};

export const line = (
  n: number,
  result: LineResult,
  over: Partial<InvoiceLine> = {},
): InvoiceLine => ({
  id: idOf(500 + n),
  rowNumber: n + 1,
  courierReference: `del_4Tz9k${n}`,
  orderReference: null,
  kind: 'delivery',
  billedMinor: '2950',
  gstMinor: null,
  chargedOn: '2026-12-20',
  result,
  sellerOrderReference: `MP-7K3D-9QX${n}-1`,
  estimateMinor: '2680',
  decision: null,
  fileKind: null,
  ...over,
});

export const LINES: readonly InvoiceLine[] = [
  line(1, 'price-different'),
  line(2, 'extra-charge', { kind: 'return', billedMinor: '580', estimateMinor: null }),
  line(3, 'price-different', { billedMinor: '1790', estimateMinor: '1610', decision: 'accepted' }),
  line(4, 'already-billed', { billedMinor: '1240', estimateMinor: null }),
  line(5, 'not-found', {
    billedMinor: '1380',
    estimateMinor: null,
    sellerOrderReference: null,
    decision: 'disputed',
  }),
  line(6, 'price-different', { billedMinor: '1520', estimateMinor: null }),
];

export const lineList = (items: readonly InvoiceLine[] = LINES) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 25,
  paging: 'pages' as const,
  hasNext: false,
  currency: 'AUD',
  counts: DETAIL.counts,
});

/** A new file of a courier: nothing remembered yet. */
export const FILE: FileAnswer = {
  format: 'csv',
  rowCount: 153,
  columns: [
    { index: 0, name: 'Delivery ID', sample: 'code', hint: 'del_\u2026' },
    { index: 1, name: 'Charge type', sample: 'text', hint: null },
    { index: 2, name: 'Total', sample: 'amount', hint: '13.40' },
    { index: 3, name: 'Drop-off address', sample: 'text', hint: null },
    { index: 4, name: 'Date', sample: 'date', hint: null },
    { index: 5, name: '', sample: 'empty', hint: null },
  ],
  layout: null,
  kinds: null,
};
export const KINDS: NonNullable<FileAnswer['kinds']> = {
  column: 1,
  words: [
    { word: 'delivery fee', kind: 'delivery' },
    { word: 'return trip', kind: null },
  ],
};

import type { OwnTaxFigures, SellerTaxFigures, TaxReport } from './types.ts';

// Example answers of the tax report, for the tests and the pictures.

export const OWN_FIGURES: OwnTaxFigures = {
  since: '2026-07-01',
  counted: null,
  rows: [
    {
      id: 'commission',
      net: '6120000',
      tax: '612000',
      waitsForAdviser: false,
      missing: 0,
      notClaimed: 0,
    },
    {
      id: 'delivery',
      net: '1840000',
      tax: '184000',
      waitsForAdviser: false,
      missing: 0,
      notClaimed: 0,
    },
    {
      id: 'courier-invoices',
      net: '-3120000',
      tax: '-312000',
      waitsForAdviser: false,
      missing: 0,
      notClaimed: 0,
    },
    {
      id: 'fees',
      net: '-719600',
      tax: '-71960',
      waitsForAdviser: false,
      missing: 0,
      notClaimed: 0,
    },
  ],
  totals: { collected: '796000', paid: '383960', toPay: '412040' },
  incomplete: false,
  waiting: 0,
  ordersWithUnknownFees: 0,
  feesInOtherCurrencies: 0,
  notClaimedInOtherCurrencies: 0,
  deliveryTaxWhileNotRegistered: '0',
};

/** Refunds took more than the sales brought, and some documents have no saved tax. */
export const REFUND_FIGURES: OwnTaxFigures = {
  ...OWN_FIGURES,
  since: '2026-11-01',
  counted: [{ from: '2026-11-01', to: '2026-12-27' }],
  rows: OWN_FIGURES.rows.map((row) =>
    row.id === 'fees'
      ? { ...row, tax: '0', net: '0', missing: 3 }
      : row.id === 'delivery'
        ? { ...row, net: '-3060000', tax: '-306000' }
        : row,
  ),
  totals: { collected: '306000', paid: '312000', toPay: '-6000' },
  incomplete: true,
  ordersWithUnknownFees: 2,
};

/** The rule changed inside the period: the GST in two of the fees is not claimed back. */
export const NOT_CLAIMED_FIGURES: OwnTaxFigures = {
  ...OWN_FIGURES,
  rows: OWN_FIGURES.rows.map((row) =>
    row.id === 'fees' ? { ...row, net: '-755580', tax: '-35980', notClaimed: 2 } : row,
  ),
  totals: { collected: '796000', paid: '347980', toPay: '448020' },
};

/** The costs wait for the tax adviser: nobody can say what is left to pay. */
export const WAITING_FIGURES: OwnTaxFigures = {
  ...OWN_FIGURES,
  rows: OWN_FIGURES.rows.map((row) =>
    row.id === 'commission' || row.id === 'delivery'
      ? row
      : { ...row, net: null, tax: null, waitsForAdviser: true },
  ),
  totals: { collected: '796000', paid: null, toPay: null },
  incomplete: true,
  waiting: 2,
  deliveryTaxWhileNotRegistered: '1250',
};

/** A quarter after the registration ended: only refunds of what was sold while it lasted. */
export const AFTER_FIGURES: OwnTaxFigures = {
  ...OWN_FIGURES,
  since: null,
  rows: OWN_FIGURES.rows.map((row) =>
    row.id === 'commission'
      ? { ...row, net: '-20000', tax: '-2000' }
      : { ...row, net: '0', tax: '0' },
  ),
  totals: { collected: '-2000', paid: '0', toPay: '-2000' },
};

export const SELLER_TOTALS: SellerTaxFigures = {
  sales: '61200000',
  taxable: '38500000',
  taxFree: '16700000',
  unregistered: '6000000',
  unrecorded: '0',
  tax: '3500000',
  refunds: '1210000',
  refundedTax: '64000',
  netTax: '3436000',
  documents: 2412,
  withoutTax: 0,
  known: 'complete',
};

export const TAX_REPORT: TaxReport = {
  period: { id: 'quarter', from: '2026-10-01', to: '2026-12-27' },
  currency: 'AUD',
  today: '2026-12-27',
  generatedAt: '2026-12-27T01:00:00.000Z',
  own: { status: 'registered', history: 'complete', figures: OWN_FIGURES, income: null },
  sellers: { history: 'complete', totals: SELLER_TOTALS },
};

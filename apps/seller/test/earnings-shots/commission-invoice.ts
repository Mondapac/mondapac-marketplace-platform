import type { CommissionInvoice } from '@mondapac/ui';

const parties = {
  issuer: {
    legalName: 'Mondapac Pty Ltd',
    businessNumber: { scheme: 'abn', number: '51 824 753 556' },
  },
  recipient: { legalName: 'Al Noor Pty Ltd', businessNumber: null },
};
const note: CommissionInvoice['notes'][number] = {
  noteId: 'n1',
  documentNumber: 'CMA-7KQ4M-000003',
  issuedOn: '2027-01-04',
  orderReference: 'MP-7K3D-9QXA-1',
  parties,
  returned: { commission: '600', tax: '60', total: '660' },
};
export const commissionInvoice: CommissionInvoice = {
  payoutId: '0190a000-0000-7000-8000-0000000000a1',
  documentNumber: 'COM-7KQ4M-000001',
  issuedOn: '2026-12-28',
  currency: 'AUD',
  parties,
  lines: [
    {
      kind: 'charge',
      basis: 'payout',
      commissionRateBps: 1500,
      taxRateBps: 1000,
      count: 12,
      base: '220000',
      commission: '33000',
      tax: '3300',
    },
    {
      kind: 'charge',
      basis: 'outside',
      commissionRateBps: null,
      taxRateBps: 1000,
      count: 1,
      base: '1000',
      commission: '110',
      tax: '11',
    },
    {
      kind: 'return',
      basis: 'earlier',
      commissionRateBps: 1500,
      taxRateBps: 1000,
      count: 2,
      base: '10000',
      commission: '1500',
      tax: '150',
    },
  ],
  total: { commission: '31610', tax: '3161', total: '34771' },
  notes: [note],
  noteCount: 1,
};

// The panel's API client, answered from fixtures. `?wallet=` picks the wallet.
const kind = new URLSearchParams(window.location.search).get('wallet') ?? 'both';
const parts = {
  both: { available: '1700', availablePromo: '500', availableRefund: '1200', held: '0' },
  promo: { available: '500', availablePromo: '500', availableRefund: '0', held: '0' },
  held: { available: '1700', availablePromo: '500', availableRefund: '1200', held: '800' },
  // The refund part is above the cap for one admin.
  big: { available: '61700', availablePromo: '500', availableRefund: '61200', held: '0' },
}[kind];

const waiting = (over: object) => ({
  id: '0190a000-0000-7000-8000-00000000abcd',
  customerAccountId: '0190a000-0000-7000-8000-0000000000c1',
  currency: 'AUD',
  promo: '500',
  refund: '61200',
  refundOutcome: 'paid-back',
  paymentReference: 're_3Nx9QeLkdIwHu7ix0aBcDeFg',
  ticketRef: 'SUP-1042',
  status: 'pending',
  approvalReason: 'issue-cap',
  requestedBy: '0190a000-0000-7000-8000-0000000000a1',
  requestedAt: '2026-12-27T01:00:00Z',
  expiresAt: '2027-01-03T01:00:00Z',
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  customerName: 'Sara Ahmadi',
  customerEmail: 'sara.ahmadi@example.test',
  requestedByName: 'Ada Admin',
  own: false,
  canDecide: true,
  ...over,
});
const QUEUE = [
  waiting({}),
  waiting({
    id: '0190a000-0000-7000-8000-00000000abce',
    customerName: 'Omar Haddad',
    customerEmail: 'omar@example.test',
    refund: '0',
    refundOutcome: null,
    paymentReference: null,
    promo: '210000',
    ticketRef: 'SUP-1077',
    approvalReason: 'daily-cap',
    own: true,
    canDecide: false,
  }),
];

export function callApi(method: string, path: string) {
  if (method === 'POST' && path.endsWith('/deletion-requests')) {
    return Promise.resolve({
      ok: false,
      failure: {
        status: 409,
        code: 'customers.account-deletion-blocked',
        details: { blockers: [{ code: 'open-orders', count: 1 }, { code: 'wallet-balance' }] },
      },
    });
  }
  if (path.endsWith('/settlements/waiting')) {
    return Promise.resolve({
      ok: true,
      status: 200,
      body: { entries: kind === 'none' ? [] : QUEUE, more: false, names: 'shown' },
    });
  }
  if (method === 'POST' && kind === 'big') {
    return Promise.resolve({ ok: true, status: 201, body: waiting({}) });
  }
  if (method === 'POST') {
    return Promise.resolve({
      ok: false,
      failure: { status: 409, code: 'wallet.balance-changed' },
    });
  }
  return Promise.resolve({
    ok: true,
    status: 200,
    body: {
      currency: 'AUD',
      marketStatus: 'active',
      accountStatus: 'active',
      issueCap: '50000',
      dailyCap: '200000',
      settlementWaits: false,
      ...parts,
    },
  });
}

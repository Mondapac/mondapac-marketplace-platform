// The panel's API client, answered from fixtures: the list route and nothing else.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ME = id(0xa1);
const OTHER = id(0xb2);
const STATUSES = ['pending', 'granted', 'approved', 'rejected', 'expired', 'pending'] as const;
const REASONS = ['goodwill', 'service-recovery', 'promotion', 'correction'];
const NAMES = [
  'Ada Lovelace',
  'Omar Khayyam',
  'Alexandria Montgomery-Fitzwilliam of Queensland',
  'مریم میرزاخانی',
  'Bo Li',
];
const customers = NAMES.map((displayName, n) => ({
  accountId: id(0xc000 + n),
  displayName,
  email: `customer${n}@example.test`,
}));
const entries = Array.from({ length: 25 }, (_, n) => n).map((n) => {
  const status = STATUSES[n % 6]!;
  const decided = status === 'approved' || status === 'rejected';
  const mine = n === 5;
  return {
    id: id(900 + n),
    customerAccountId: id(0xc000 + n),
    // One customer without a name, and one whose name is long.
    customerName: n === 2 ? null : NAMES[n % 5]!,
    customerEmail: `customer${n}@example.test`,
    requestedByName: 'Grace Hopper',
    decidedByName: decided ? 'Alan Turing' : null,
    amount: String(2500 + n * 18750),
    currency: 'AUD',
    reasonCode: REASONS[n % 4]!,
    note: n % 3 === 0 ? 'Late delivery of the weekly box.\nCustomer called twice.' : null,
    status,
    approvalReason: status === 'granted' ? null : n % 2 === 0 ? 'issue-cap' : 'daily-cap',
    requestedBy: mine ? ME : OTHER,
    requestedAt: `2026-11-${String(1 + (n % 15)).padStart(2, '0')}T0${n % 10}:30:00Z`,
    expiresAt:
      status === 'pending' ? `2026-11-${String(18 + (n % 6)).padStart(2, '0')}T01:00:00Z` : null,
    decidedBy: decided ? OTHER : null,
    decidedAt: decided ? `2026-11-${String(2 + (n % 15)).padStart(2, '0')}T03:00:00Z` : null,
    decisionReason: status === 'rejected' ? 'duplicate' : null,
    journalId: status === 'granted' || status === 'approved' ? id(5000 + n) : null,
    left: status === 'granted' || status === 'approved' ? String(1250 + n * 9375) : null,
    takenBack: status === 'approved' ? '1250' : '0',
    actions:
      status === 'pending' && !mine
        ? ['open', 'approve', 'reject']
        : status === 'granted' || status === 'approved'
          ? ['open', 'take-back']
          : ['open'],
  };
});

/** The queue of the second admin: a take-back, a settlement, and a take-back this admin asked for. */
const waiting = {
  customerAccountId: id(0xc000),
  customerName: NAMES[0],
  customerEmail: 'customer0@example.test',
  requestedByName: 'Grace Hopper',
  currency: 'AUD',
  requestedBy: OTHER,
  requestedAt: '2026-11-15T01:00:00Z',
  expiresAt: '2026-11-24T01:00:00Z',
  status: 'pending',
  approvalReason: 'issue-cap',
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  own: false,
  canDecide: true,
};
const takeBack = {
  ...waiting,
  id: id(700),
  kind: 'take-back',
  creditRequestId: id(902),
  takeBackReason: 'wrong-customer',
  promo: '20000',
  refund: '0',
  refundOutcome: null,
  paymentReference: null,
  ticketRef: null,
  credit: { given: '40000', takenBack: '1250', left: '20000' },
};
const WAITING = {
  entries: [
    takeBack,
    {
      ...waiting,
      id: id(701),
      customerAccountId: id(0xc002),
      customerName: NAMES[2],
      kind: 'settle',
      creditRequestId: null,
      takeBackReason: null,
      promo: '500',
      refund: '61200',
      refundOutcome: 'paid-back',
      paymentReference: 're_3Nx9',
      ticketRef: 'SUP-1042',
      credit: null,
    },
    {
      ...takeBack,
      id: id(702),
      requestedBy: ME,
      ticketRef: 'SUP-2042',
      own: true,
      canDecide: false,
    },
  ],
  more: false,
  names: 'shown',
};

const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body });

export function callApi(method: string, path: string, body?: { readonly amount?: string }) {
  if (path === 'wallet/admin/credit-summary') {
    if (window.location.search.includes('figures=fail')) {
      return Promise.resolve({ ok: false, failure: { status: 503, code: 'wallet.unavailable' } });
    }
    return ok({
      currency: 'AUD',
      owed: '124000',
      expiresSoon: '8500',
      waiting: '5000',
      waitingCount: 1,
    });
  }
  if (path === 'wallet/admin/settlements/waiting') return ok(WAITING);
  if (path.endsWith('/take-back')) {
    if (method === 'GET') {
      return ok({
        creditRequestId: id(902),
        currency: 'AUD',
        amount: '40000',
        takenBack: '1250',
        left: '20000',
        alone: '3750',
        requestWaits: false,
      });
    }
    return ok({
      status: Number(body?.amount) > 3750 ? 'pending' : 'settled',
      expiresAt: '2026-11-24T01:00:00Z',
    });
  }
  if (path.includes('/usages')) return ok({ items: [], nextCursor: null });
  if (path.startsWith('promotions/admin/customers/')) {
    const credit = (n: number, over: object) => ({
      id: id(980 + n),
      promotionId: id(990),
      kind: 'CASHBACK',
      orderId: id(991),
      amountMinor: '1000',
      currency: 'AUD',
      status: 'GRANTED',
      takenBackMinor: '0',
      walletGrantId: id(970 + n),
      createdAt: `2026-11-0${n}T01:00:00Z`,
      settledAt: null,
      ...over,
    });
    return ok({
      items: [
        credit(5, { status: 'PENDING', walletGrantId: null }),
        credit(4, { kind: 'REFERRER_REWARD', amountMinor: '40000', takenBackMinor: '1250' }),
        credit(3, { kind: 'REFEREE_REWARD', takenBackMinor: '1000' }),
        credit(2, {}),
      ],
      nextCursor: null,
    });
  }
  if (path === 'customers/admin/list') return ok({ items: customers });
  if (path.startsWith('wallet/admin/customers/')) {
    return ok({
      customerAccountId: path.split('/').pop(),
      customerName: 'Ada Lovelace',
      customerEmail: 'customer0@example.test',
      currency: 'AUD',
      marketStatus: 'active',
      accountStatus: 'active',
      available: '1250',
      held: '0',
      balanceCap: '50000',
      roomUnderCap: '48750',
      issueCap: '5000',
      dailyCap: '50000',
      usedToday: '1500',
    });
  }
  if (method === 'POST' && path === 'wallet/admin/credits') {
    const waits = Number(body?.amount) > 5000;
    return ok({
      ...entries[0],
      amount: body?.amount,
      status: waits ? 'pending' : 'granted',
      approvalReason: waits ? 'issue-cap' : null,
      expiresAt: waits ? '2026-11-20T01:00:00Z' : null,
    });
  }
  if (path.startsWith('wallet/admin/credit-requests?')) {
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        entries,
        counts: { pending: 8, decided: 31, granted: 54, all: 93 },
        total: 93,
        page: 1,
        pageSize: 25,
        nextCursor: null,
        names: 'shown',
        searchCapped: false,
      },
    });
  }
  return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } });
}

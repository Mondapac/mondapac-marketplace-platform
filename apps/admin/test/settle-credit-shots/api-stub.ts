// The panel's API client, answered from fixtures. `?wallet=` picks the wallet.
const kind = new URLSearchParams(window.location.search).get('wallet') ?? 'both';
const parts = {
  both: { available: '1700', availablePromo: '500', availableRefund: '1200', held: '0' },
  promo: { available: '500', availablePromo: '500', availableRefund: '0', held: '0' },
  held: { available: '1700', availablePromo: '500', availableRefund: '1200', held: '800' },
}[kind];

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
  if (method === 'POST') {
    return Promise.resolve({
      ok: false,
      failure: { status: 409, code: 'wallet.balance-changed' },
    });
  }
  return Promise.resolve({
    ok: true,
    status: 200,
    body: { currency: 'AUD', marketStatus: 'active', accountStatus: 'active', ...parts },
  });
}

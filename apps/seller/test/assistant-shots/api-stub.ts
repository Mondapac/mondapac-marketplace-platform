// The panel's API client for the seller assistant shots: the state comes from `?s=`, a message
// gets a fixed checked answer.
const scenario = new URLSearchParams(globalThis.location.search).get('s') ?? 'available';
const usage = { messagesUsed: 180, messagesPerMonth: 300, resetsOn: '2027-01-01' };
export function callApi(method: string, path: string) {
  if (method === 'GET' && path === 'assistant/own/seller-assistant') {
    if (scenario === 'failed')
      return Promise.resolve({ ok: false, failure: { status: 503, code: 'unknown' } });
    const state = scenario === 'conversation' ? 'available' : scenario;
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        state,
        usage:
          state === 'not-in-plan'
            ? null
            : state === 'limit-reached'
              ? { ...usage, messagesUsed: 300 }
              : usage,
        features: ['price-list', 'bulk-edit', 'today'],
        retentionDays: 30,
      },
    });
  }
  return Promise.resolve({
    ok: true,
    status: 200,
    body: {
      conversationId: 'c',
      sentences: [
        'Your offer for Basmati rice 5 kg is waiting for review.',
        'Open the offer to see the reason and what to change.',
      ],
      notices: ['see-cards'],
      usage: { ...usage, messagesUsed: 181 },
    },
  });
}

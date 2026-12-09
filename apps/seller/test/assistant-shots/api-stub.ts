// The panel's API client for the seller assistant shots: the state comes from `?s=`, a message
// gets a fixed checked answer.
const scenario = new URLSearchParams(globalThis.location.search).get('s') ?? 'available';
const usage = { messagesUsed: 180, messagesPerMonth: 300, resetsOn: '2027-01-01' };
const today = {
  offers: { drafts: 5, inReview: 3, changesNeeded: 1, badgePaused: 2, capped: false },
  stock: { low: 4, out: 12, capped: false },
  asOf: '2026-12-09T09:00:00Z',
};
const noToday = {
  offers: { drafts: 0, inReview: 0, changesNeeded: 0, badgePaused: 0, capped: false },
  stock: { low: 0, out: 0, capped: false },
  asOf: '2026-12-09T09:00:00Z',
};
export function callApi(method: string, path: string) {
  if (method === 'GET' && path === 'assistant/own/seller-assistant/today') {
    if (scenario === 'today-failed')
      return Promise.resolve({
        ok: false,
        failure: { status: 503, code: 'assistant.unavailable' },
      });
    return Promise.resolve({
      ok: true,
      status: 200,
      body: scenario === 'today-empty' ? noToday : today,
    });
  }
  if (method === 'GET' && path === 'assistant/own/seller-assistant') {
    if (scenario === 'failed')
      return Promise.resolve({ ok: false, failure: { status: 503, code: 'unknown' } });
    const state = ['conversation', 'today-empty', 'today-failed'].includes(scenario)
      ? 'available'
      : scenario;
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
